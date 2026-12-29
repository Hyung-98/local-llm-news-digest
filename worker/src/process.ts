import { kstDate } from '../../supabase/functions/_shared/dates.ts'
import { clip } from '../../supabase/functions/_shared/feeds.ts'
import { classify, defaultKind, type Kind } from './classify.ts'
import { findSameStory } from './dedupe.ts'
import type { loadText } from './extract.ts'
import { LlmStalledError, LlmUnavailableError, type Generate } from './llm.ts'
import { hasRoom, planBatch } from './plan.ts'
import type { PendingArticle, Store } from './store.ts'
import { summarize, type Summary } from './summarize.ts'

const MAX_ATTEMPTS = 3
const MAX_LOG_TITLE = 80
export const MIN_TEXT = 40 // 이보다 짧으면 모델이 지어낼 수밖에 없다

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

// 로그에서 기사를 알아볼 수 있게 매체와 원제를 붙인다. 한 줄을 넘지 않게 한다.
function nameOf(a: PendingArticle): string {
  const title = a.title.replace(/\s+/g, ' ').trim()
  return `기사 ${a.id} [${a.source}] ${title.length > MAX_LOG_TITLE ? `${clip(title, MAX_LOG_TITLE)}…` : title}`
}

export async function run(d: {
  store: Store
  gen: Generate
  probe: () => Promise<void> // 모델이 기사와 무관하게 실패하면 던진다
  model: string
  load: typeof loadText
  modelReady?: () => Promise<string | null> // 처리할 기사가 있을 때만 부른다. 쓸 수 없으면 이유
  now?: Date
  log?: (message: string) => void
}): Promise<{ done: number; attached: number; failed: number; stopped: boolean; reason?: string }> {
  const { store, gen, probe, model, load, modelReady = async () => null, now = new Date(), log = () => {} } = d
  const counts = { done: 0, attached: 0, failed: 0 }

  async function saveFailed(a: PendingArticle, kind: Kind): Promise<void> {
    await store.saveStory(a.id, { titleKo: a.title, lines: [], basis: 'failed', model, kind })
    counts.failed++
    await store.touch()
  }

  // 오류가 모델 전체의 문제면 이유를, 이 기사만의 문제면 null을 돌려준다.
  async function modelProblem(error: unknown): Promise<string | null> {
    if (!(error instanceof LlmUnavailableError)) return null
    if (!(error instanceof LlmStalledError)) return error.message
    try {
      await probe()
      return null
    } catch (probeError) {
      return `${error.message} · 확인 요청도 실패: ${messageOf(probeError)}`
    }
  }

  const pending = await store.pending()
  // 앱은 touch 시각으로 "처리 중"을 표시한다. 대기 기사가 있으면 실제로 처리한 뒤에만 남긴다.
  if (pending.length === 0) {
    await store.touch()
    return { ...counts, stopped: false }
  }

  const days = [...new Set(pending.map((a) => a.collectedOn))]
  const used = await store.usedByDay(days)
  const plan = planBatch(pending, used, kstDate(now))
  if (plan.skip.length > 0) await store.skip(plan.skip)
  if (plan.process.length > 0) {
    const reason = await modelReady()
    if (reason !== null) return { ...counts, stopped: true, reason }
  }

  // 이번에 실패해 다시 시도할 기사도 자리를 차지한다.
  const take = (a: PendingArticle, kind: Kind) => {
    used[a.collectedOn] ??= { news: 0, info: 0 }
    used[a.collectedOn][kind]++
  }

  // 멈춰야 하면 이유를, 이 기사만 넘어가면 되면 null을 돌려준다.
  async function modelFailed(a: PendingArticle, kind: Kind, error: unknown): Promise<string | null> {
    const reason = await modelProblem(error)
    if (reason !== null) {
      log(`${nameOf(a)} 처리 중 멈춤. 실패로 세지 않는다`)
      return reason
    }
    take(a, kind)
    log(`${nameOf(a)} 처리 실패(${a.attempts + 1}/${MAX_ATTEMPTS}): ${messageOf(error)}`)
    if ((await store.addAttempt(a.id)) >= MAX_ATTEMPTS) await saveFailed(a, kind)
    return null
  }

  for (const article of plan.process) {
    const { text, basis } = await load(article.url, article.feedText)
    if (text.trim().length < MIN_TEXT) {
      log(`${nameOf(article)} 처리 실패: 읽을 수 있는 글이 없다`)
      const kind = defaultKind(article.source)
      if (hasRoom(used, article.collectedOn, kind)) {
        take(article, kind)
        await saveFailed(article, kind)
      } else {
        await store.skip([article.id])
      }
      continue
    }
    const input = { source: article.source, title: article.title, text }

    // 모델 호출만 잡는다. DB 오류는 시도 횟수에 넣지 않고 던진다.
    let kind = defaultKind(article.source)
    try {
      kind = await classify(gen, input)
    } catch (error) {
      const reason = await modelFailed(article, kind, error)
      if (reason !== null) return { ...counts, stopped: true, reason }
      continue
    }
    if (!hasRoom(used, article.collectedOn, kind)) {
      await store.skip([article.id])
      continue
    }

    // 뉴스와 정보글을 한 소식으로 묶지 않도록 같은 분류의 소식하고만 비교한다.
    const candidates = await store.candidates(article.collectedOn, kind)
    let same: number | null
    let summary: Summary | undefined
    try {
      same = await findSameStory(gen, input, candidates)
      if (same === null) summary = await summarize(gen, input, kind)
    } catch (error) {
      const reason = await modelFailed(article, kind, error)
      if (reason !== null) return { ...counts, stopped: true, reason }
      continue
    }

    // 이미 있는 소식에 원문만 더한 기사는 읽을 거리를 늘리지 않으므로 한도에 넣지 않는다.
    if (summary) {
      take(article, kind)
      // Postgres는 NUL을 거부해서, 남겨 두면 저장이 매번 실패한다.
      await store.saveStory(article.id, {
        titleKo: clip(summary.titleKo, summary.titleKo.length),
        lines: summary.lines.map((line) => clip(line, line.length)),
        basis,
        model,
        kind,
      })
      counts.done++
    } else {
      await store.attach(article.id, same!)
      counts.attached++
    }
    await store.touch()
  }
  return { ...counts, stopped: false }
}
