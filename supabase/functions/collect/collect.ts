import { kstDate } from '../_shared/dates.ts'
import { FEEDS, parseFeed, type FeedItem, type Source } from '../_shared/feeds.ts'

export interface CollectStore {
  hasArticles(): Promise<boolean>
  insertNew(rows: (FeedItem & { collectedOn: string })[]): Promise<number> // url 충돌은 무시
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
  return parseFeed(source, await response.text())
}

function isRecent(item: FeedItem, now: Date, windowMs: number): boolean {
  const published = Date.parse(item.publishedAt)
  if (published - now.getTime() > MAX_FUTURE_MS) return false
  // 날짜만 아는 글은 00:00으로 적혀 있어, 그날 늦게 나온 글이 창 밖으로 밀리지 않게 그날의 끝으로 본다.
  const latest = item.hasTime ? published : Date.parse(`${item.publishedAt.slice(0, 10)}T23:59:59.999Z`)
  return now.getTime() - latest <= windowMs
}

export async function collect(d: { fetchFn: typeof fetch; store: CollectStore; now: Date }):
  Promise<{ inserted: number; failedFeeds: Source[] }> {
  const windowMs = (await d.store.hasArticles()) ? WINDOW_MS : FIRST_WINDOW_MS
  const sources = Object.keys(FEEDS) as Source[]
  const results = await Promise.allSettled(sources.map((source) => readFeed(d.fetchFn, source)))

  const failedFeeds: Source[] = []
  const rows = new Map<string, FeedItem & { collectedOn: string }>()
  const collectedOn = kstDate(d.now)
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      failedFeeds.push(sources[i])
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
      console.warn(`feed ${sources[i]} failed: ${reason}`)
      return
    }
    for (const item of result.value) {
      if (isRecent(item, d.now, windowMs) && !rows.has(item.url)) rows.set(item.url, { ...item, collectedOn })
    }
  })

  const inserted = rows.size > 0 ? await d.store.insertNew([...rows.values()]) : 0
  const allFailed = failedFeeds.length === sources.length
  await d.store.finish({ collectedAt: allFailed ? null : d.now.toISOString(), failedFeeds })
  return { inserted, failedFeeds }
}
