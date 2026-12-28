import { fetchHome, fetchStory } from '../news'

const now = new Date('2026-12-27T15:30:00Z') // KST 12월 28일 00:30
const BASE = 'https://project.supabase.co'
const ARTICLE_COLUMNS = 'articles(source,url,title_original,published_at,has_time)'

const row = {
  id: 3, kind: 'info', title_ko: '제목', lines: ['가', '나', '다'], basis: 'body', collected_on: '2026-12-28',
  articles: [
    { source: 'mit', url: 'https://example.com/b', title_original: 'B', published_at: '2026-12-27T05:00:00+00:00', has_time: true },
    { source: 'openai', url: 'https://example.com/a', title_original: 'A', published_at: '2026-12-27T00:00:00+00:00', has_time: false },
  ],
}

type Table = 'stories' | 'app_status' | 'articles'
let requests: { method: string; url: URL }[]
let failing: Table | null
let storyRows: unknown[]

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = BASE
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test'
  requests = []
  failing = null
  storyRows = [row]
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    requests.push({ method, url })
    const table = url.pathname.split('/').pop() as Table
    if (table === failing) return json(method === 'HEAD' ? null : { code: '42501', message: 'permission denied' }, 401)
    if (table === 'articles') return json(null, 200, { 'content-range': '0-0/5' })
    if (table === 'app_status') return json({ last_collected_at: '2026-12-26T20:31:00+00:00', worker_last_seen_at: null, failed_feeds: ['openai'] })
    return json(storyRows)
  })
})
afterEach(() => jest.restoreAllMocks())

const requestFor = (table: Table) => {
  const found = requests.find((r) => r.url.pathname.endsWith(`/${table}`))
  if (!found) throw new Error(`${table} 요청이 없다`)
  return found
}

test('오늘 포함 7일의 소식과 상태를 세 번의 요청으로 가져온다', async () => {
  const home = await fetchHome(now)
  expect(home.status).toEqual({ lastCollectedAt: '2026-12-26T20:31:00+00:00', workerLastSeenAt: null, pendingCount: 5, failedFeeds: ['openai'] })
  expect(home.stories).toEqual([{
    id: 3, kind: 'info', titleKo: '제목', lines: ['가', '나', '다'], basis: 'body', collectedOn: '2026-12-28',
    links: [
      { source: 'openai', url: 'https://example.com/a', titleOriginal: 'A', publishedAt: '2026-12-27T00:00:00+00:00', hasTime: false },
      { source: 'mit', url: 'https://example.com/b', titleOriginal: 'B', publishedAt: '2026-12-27T05:00:00+00:00', hasTime: true },
    ],
  }])
  expect(requests).toHaveLength(3)
  expect(requestFor('stories').url.searchParams.get('collected_on')).toBe('gte.2026-12-22')
  expect(requestFor('articles').method).toBe('HEAD')
  expect(requestFor('articles').url.searchParams.get('status')).toBe('eq.pending')
})

test('feed_text와 attempts를 요청하지 않는다', async () => {
  await fetchHome(now)
  await fetchStory(3)
  const selects = requests.map((r) => `${r.url.pathname.split('/').pop()}:${r.url.searchParams.get('select')}`)
  expect(selects.sort()).toEqual([
    'app_status:last_collected_at,worker_last_seen_at,failed_feeds',
    'articles:id',
    `stories:id,kind,title_ko,lines,basis,collected_on,${ARTICLE_COLUMNS}`,
    `stories:id,kind,title_ko,lines,basis,collected_on,${ARTICLE_COLUMNS}`,
  ])
})

test.each(['stories', 'app_status', 'articles'] as const)('Supabase 오류는 빈 목록이 아니라 throw (%s)', async (table) => {
  failing = table
  await expect(fetchHome(now)).rejects.toThrow('불러오기 실패')
})

test('소식 하나 조회의 오류도 throw', async () => {
  failing = 'stories'
  await expect(fetchStory(3)).rejects.toThrow('불러오기 실패')
})

test('대기 건수를 받지 못하면 0으로 치지 않고 throw', async () => {
  jest.mocked(globalThis.fetch).mockImplementation(async (input) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/articles')) return json(null)
    if (url.pathname.endsWith('/app_status')) return json({ last_collected_at: null, worker_last_seen_at: null, failed_feeds: [] })
    return json([])
  })
  await expect(fetchHome(now)).rejects.toThrow('불러오기 실패')
})

test('id로 소식 하나를 가져온다', async () => {
  const story = await fetchStory(3)
  expect(story?.links.map((l) => l.titleOriginal)).toEqual(['A', 'B'])
  expect(requestFor('stories').url.searchParams.get('id')).toBe('eq.3')
})

test('없는 id는 null', async () => {
  storyRows = []
  await expect(fetchStory(999)).resolves.toBeNull()
})

test.each([0, -1, 1.5, Number.NaN, Infinity])('양의 정수가 아닌 id(%p)는 요청 없이 null', async (id) => {
  await expect(fetchStory(id)).resolves.toBeNull()
  expect(requests).toHaveLength(0)
})
