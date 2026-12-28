import { addDays } from '../../supabase/functions/_shared/dates.ts'
import { possibleKinds, type Kind } from './classify.ts'
import type { PendingArticle, Used } from './store.ts'

const PER_DAY: Record<Kind, number> = { news: 15, info: 5 }
const APP_DAYS = 7 // 앱 목록이 보여주는 날짜 수(오늘 포함)

export const hasRoom = (used: Used, day: string, kind: Kind) => (used[day]?.[kind] ?? 0) < PER_DAY[kind]

// 최신 기사부터 늘어놓는다. 분류하지 않아도 자리가 없는 것이 분명한 기사는 미리 뺀다.
// 나머지는 분류한 뒤에야 자리를 알 수 있어 process.ts가 하나씩 확인한다.
export function planBatch(pending: PendingArticle[], used: Used, today: string):
  { process: PendingArticle[]; skip: number[] } {
  const newestFirst = [...pending].sort((a, b) =>
    b.collectedOn.localeCompare(a.collectedOn) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const oldest = addDays(today, 1 - APP_DAYS)
  const process: PendingArticle[] = []
  const skip: number[] = []
  for (const article of newestFirst) {
    const open = possibleKinds(article.source).some((kind) => hasRoom(used, article.collectedOn, kind))
    if (article.collectedOn >= oldest && open) process.push(article)
    else skip.push(article.id)
  }
  return { process, skip }
}
