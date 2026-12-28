import { getClient } from './supabase'
import { kstDate } from './view-model'

export type Source =
  | 'techcrunch' | 'mit' | 'openai' | 'decoder' | 'deepmind' | 'mistral' | 'marktechpost' | 'huggingface' | 'simon'
export type Kind = 'news' | 'info'
export interface Link { source: Source; url: string; titleOriginal: string; publishedAt: string; hasTime: boolean }
export interface Story {
  id: number; kind: Kind; titleKo: string; lines: string[]
  basis: 'body' | 'excerpt' | 'failed'; collectedOn: string; links: Link[] // 발행순
}
export interface Status { lastCollectedAt: string | null; workerLastSeenAt: string | null; pendingCount: number; failedFeeds: Source[] }

// articles는 공개된 열만 읽을 수 있다. '*'나 다른 열을 넣으면 요청 전체가 거부된다.
const STORY_COLUMNS = 'id,kind,title_ko,lines,basis,collected_on,articles(source,url,title_original,published_at,has_time)'
const HOME_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

interface StoryRow {
  id: number; kind: Kind; title_ko: string; lines: string[]; basis: Story['basis']; collected_on: string
  articles: { source: Source; url: string; title_original: string; published_at: string; has_time: boolean }[]
}

async function check<R extends { error: { message?: string } | null; status: number }>(query: PromiseLike<R>): Promise<R> {
  const result = await query
  if (result.error) throw loadError(`HTTP ${result.status} ${result.error.message ?? ''}`)
  return result
}

const loadError = (detail: string) => new Error(`소식 불러오기 실패: ${detail.trim()}`)

function toStory(row: StoryRow): Story {
  return {
    id: row.id,
    kind: row.kind,
    titleKo: row.title_ko,
    lines: row.lines,
    basis: row.basis,
    collectedOn: row.collected_on,
    links: row.articles
      .map((a) => ({
        source: a.source, url: a.url, titleOriginal: a.title_original, publishedAt: a.published_at, hasTime: a.has_time,
      }))
      .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt)),
  }
}

export async function fetchHome(now: Date): Promise<{ stories: Story[]; status: Status }> {
  const db = getClient()
  const since = kstDate(new Date(now.getTime() - (HOME_DAYS - 1) * DAY_MS))
  const [stories, appStatus, pending] = await Promise.all([
    check(db.from('stories').select(STORY_COLUMNS).gte('collected_on', since)),
    check(db.from('app_status').select('last_collected_at,worker_last_seen_at,failed_feeds').eq('id', 1).single()),
    check(db.from('articles').select('id', { count: 'exact', head: true }).eq('status', 'pending')),
  ])
  if (pending.count === null) throw loadError('대기 건수를 받지 못했습니다')
  const row = appStatus.data as { last_collected_at: string | null; worker_last_seen_at: string | null; failed_feeds: Source[] }
  return {
    stories: (stories.data as unknown as StoryRow[]).map(toStory),
    status: {
      lastCollectedAt: row.last_collected_at,
      workerLastSeenAt: row.worker_last_seen_at,
      pendingCount: pending.count,
      failedFeeds: row.failed_feeds,
    },
  }
}

export async function fetchStory(id: number): Promise<Story | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const { data } = await check(getClient().from('stories').select(STORY_COLUMNS).eq('id', id).maybeSingle())
  return data ? toStory(data as unknown as StoryRow) : null
}
