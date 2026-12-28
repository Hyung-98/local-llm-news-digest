import type { PendingArticle } from './store.ts'

const PER_DAY = 15

export function planBatch(pending: PendingArticle[], usedByDay: Record<string, number>):
  { process: PendingArticle[]; skip: number[] } {
  const newestFirst = [...pending].sort((a, b) =>
    b.collectedOn.localeCompare(a.collectedOn) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const used = { ...usedByDay }
  const process: PendingArticle[] = []
  const skip: number[] = []
  for (const article of newestFirst) {
    const count = used[article.collectedOn] ?? 0
    if (count < PER_DAY) {
      used[article.collectedOn] = count + 1
      process.push(article)
    } else {
      skip.push(article.id)
    }
  }
  return { process, skip }
}
