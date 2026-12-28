import { kstDate } from '../../supabase/functions/_shared/dates.ts'
import { clip } from '../../supabase/functions/_shared/feeds.ts'
import { findSameStory } from './dedupe.ts'
import type { loadText } from './extract.ts'
import { LlmStalledError, LlmUnavailableError, type Generate } from './llm.ts'
import { planBatch } from './plan.ts'
import type { PendingArticle, Store } from './store.ts'
import { summarize, type Summary } from './summarize.ts'

const MAX_ATTEMPTS = 3
const MIN_TEXT = 40 // 이보다 짧으면 모델이 지어낼 수밖에 없다

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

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

  async function saveFailed(a: PendingArticle): Promise<void> {
    await store.saveStory(a.id, { titleKo: a.title, lines: [], basis: 'failed', model })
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
  const plan = planBatch(pending, await store.usedByDay(days), kstDate(now))
  if (plan.skip.length > 0) await store.skip(plan.skip)
  if (plan.process.length > 0) {
    const reason = await modelReady()
    if (reason !== null) return { ...counts, stopped: true, reason }
  }

  for (const article of plan.process) {
    const { text, basis } = await load(article.url, article.feedText)
    if (text.trim().length < MIN_TEXT) {
      log(`기사 ${article.id} 처리 실패: 읽을 수 있는 글이 없다`)
      await saveFailed(article)
      continue
    }
    const candidates = await store.candidates(article.collectedOn)
    const input = { title: article.title, text }

    // 여기서는 모델 호출만 잡는다. DB 오류는 시도 횟수에 넣지 않고 던진다.
    let same: number | null
    let summary: Summary | undefined
    try {
      same = await findSameStory(gen, input, candidates)
      if (same === null) summary = await summarize(gen, input)
    } catch (error) {
      const reason = await modelProblem(error)
      if (reason !== null) return { ...counts, stopped: true, reason }
      log(`기사 ${article.id} 처리 실패: ${messageOf(error)}`)
      if ((await store.addAttempt(article.id)) >= MAX_ATTEMPTS) await saveFailed(article)
      continue
    }

    if (summary) {
      // Postgres는 NUL을 거부해서, 남겨 두면 저장이 매번 실패한다.
      await store.saveStory(article.id, {
        titleKo: clip(summary.titleKo, summary.titleKo.length),
        lines: summary.lines.map((line) => clip(line, line.length)),
        basis,
        model,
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
