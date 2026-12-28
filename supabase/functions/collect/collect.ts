import { kstDate } from '../_shared/dates.ts'
import { FEEDS, parseFeed, type FeedItem, type Source } from '../_shared/feeds.ts'

export type NewArticle = FeedItem & { collectedOn: string; status: 'pending' | 'skipped' }

export interface CollectStore {
  hasArticles(source: Source): Promise<boolean>
  insertNew(rows: NewArticle[]): Promise<number> // url 충돌은 무시
  finish(r: { collectedAt: string | null; failedFeeds: Source[] }): Promise<void>
}

const HOUR_MS = 60 * 60 * 1000
const FIRST_WINDOW_MS = 48 * HOUR_MS
const WINDOW_MS = 7 * 24 * HOUR_MS
const MAX_FUTURE_MS = 24 * HOUR_MS
const TIMEOUT_MS = 30_000

async function readFeed(fetchFn: typeof fetch, source: Source): Promise<FeedItem[]> {
  const response = await fetchFn(FEEDS[source], {
    headers: { 'User-Agent': 'ai-news-reader/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const items = parseFeed(source, await response.text())
  // 정상인 피드에는 늘 지난 글이 있다. 비어 있으면 피드 형식이 바뀐 것이다.
  if (items.length === 0) throw new Error('no usable items')
  return items
}

function isRecent(item: FeedItem, now: Date, windowMs: number): boolean {
  const published = Date.parse(item.publishedAt)
  if (published - now.getTime() > MAX_FUTURE_MS) return false
  // 날짜만 아는 글은 00:00이나 12:00으로 적혀 있어, 그날 늦게 나온 글이 창 밖으로 밀리지 않게 그날의 끝으로 본다.
  const latest = item.hasTime ? published : Date.parse(`${item.publishedAt.slice(0, 10)}T23:59:59.999Z`)
  return now.getTime() - latest <= windowMs
}

export async function collect(d: { fetchFn: typeof fetch; store: CollectStore; now: Date }):
  Promise<{ inserted: number; failedFeeds: Source[] }> {
  const sources = Object.keys(FEEDS) as Source[]
  const known = await Promise.all(sources.map((source) => d.store.hasArticles(source)))
  const results = await Promise.allSettled(sources.map((source) => readFeed(d.fetchFn, source)))

  const failedFeeds: Source[] = []
  const rows = new Map<string, NewArticle>()
  const collectedOn = kstDate(d.now)
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      failedFeeds.push(sources[i])
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
      console.warn(`feed ${sources[i]} failed: ${reason}`)
      return
    }
    for (const item of result.value) {
      if (!isRecent(item, d.now, WINDOW_MS) || rows.has(item.url)) continue
      // 처음 읽는 매체의 지난 글도 건너뜀으로 남겨 둔다. 그러지 않으면 다음 수집이 새 글로 가져온다.
      const isNew = known[i] || isRecent(item, d.now, FIRST_WINDOW_MS)
      rows.set(item.url, isNew
        ? { ...item, collectedOn, status: 'pending' }
        : { ...item, text: '', collectedOn, status: 'skipped' })
    }
  })

  const inserted = rows.size > 0 ? await d.store.insertNew([...rows.values()]) : 0
  const allFailed = failedFeeds.length === sources.length
  await d.store.finish({ collectedAt: allFailed ? null : d.now.toISOString(), failedFeeds })
  return { inserted, failedFeeds }
}
