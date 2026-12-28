import { addDays } from '../../supabase/functions/_shared/dates.ts'
import type { PendingArticle } from './store.ts'

const PER_DAY = 15
const APP_DAYS = 7 // 앱 목록이 보여주는 날짜 수(오늘 포함)

export function planBatch(pending: PendingArticle[], usedByDay: Record<string, number>, today: string):
  { process: PendingArticle[]; skip: number[] } {
  const newestFirst = [...pending].sort((a, b) =>
    b.collectedOn.localeCompare(a.collectedOn) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const oldest = addDays(today, 1 - APP_DAYS)
  const used = { ...usedByDay }
  const process: PendingArticle[] = []
  const skip: number[] = []
  for (const article of newestFirst) {
    const count = used[article.collectedOn] ?? 0
    if (article.collectedOn >= oldest && count < PER_DAY) {
      used[article.collectedOn] = count + 1
      process.push(article)
    } else {
      skip.push(article.id)
    }
  }
  return { process, skip }
}
