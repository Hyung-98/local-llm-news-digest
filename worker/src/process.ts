import { clip } from '../../supabase/functions/_shared/feeds.ts'
import { findSameStory } from './dedupe.ts'
import type { loadText } from './extract.ts'
import { LlmStalledError, LlmUnavailableError, type Generate } from './llm.ts'
import { planBatch } from './plan.ts'
import type { PendingArticle, Store } from './store.ts'
import { summarize, type Summary } from './summarize.ts'

const MAX_ATTEMPTS = 3

export async function run(d: {
  store: Store
  gen: Generate
  model: string
  load: typeof loadText
  log?: (message: string) => void
}): Promise<{ done: number; attached: number; failed: number; stopped: boolean; reason?: string }> {
  const { store, gen, model, load, log = () => {} } = d
  const counts = { done: 0, attached: 0, failed: 0 }

  async function countAttempt(a: PendingArticle): Promise<void> {
    if ((await store.addAttempt(a.id)) < MAX_ATTEMPTS) return
    await store.saveStory(a.id, { titleKo: a.title, lines: [], basis: 'failed', model })
    counts.failed++
  }

  await store.touch()
  const pending = await store.pending()
  const days = [...new Set(pending.map((a) => a.collectedOn))]
  const plan = planBatch(pending, await store.usedByDay(days))
  if (plan.skip.length > 0) await store.skip(plan.skip)

  for (const article of plan.process) {
    await store.touch()
    const candidates = await store.candidates(article.collectedOn)
    const { text, basis } = await load(article.url, article.feedText)
    const input = { title: article.title, text }

    // 여기서는 모델 호출만 잡는다. DB 오류는 시도 횟수에 넣지 않고 던진다.
    let same: number | null
    let summary: Summary | undefined
    try {
      same = await findSameStory(gen, input, candidates)
      if (same === null) summary = await summarize(gen, input)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (error instanceof LlmUnavailableError) {
        if (error instanceof LlmStalledError) await countAttempt(article)
        return { ...counts, stopped: true, reason }
      }
      log(`기사 ${article.id} 처리 실패: ${reason}`)
      await countAttempt(article)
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
  }
  return { ...counts, stopped: false }
}
