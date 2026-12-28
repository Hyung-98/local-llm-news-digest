import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { collect, type CollectStore } from '../supabase/functions/collect/collect.ts'
import { FEEDS, type Source } from '../supabase/functions/_shared/feeds.ts'

const now = new Date('2026-12-27T20:30:00Z')
const HOUR = 60 * 60 * 1000
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR)

const item = (path: string, publishedAt: Date) =>
  `<item><title>${path}</title><link>https://example.com/${path}</link><pubDate>${publishedAt.toUTCString()}</pubDate></item>`
const rss = (...items: string[]) => `<rss version="2.0"><channel>${items.join('')}</channel></rss>`

function fakeFetch(feeds: Partial<Record<Source, string | Response | Error>>) {
  return vi.fn<typeof fetch>(async (input) => {
    const source = (Object.keys(FEEDS) as Source[]).find((s) => FEEDS[s] === input)!
    const reply = feeds[source] ?? rss()
    if (reply instanceof Error) throw reply
    return typeof reply === 'string' ? new Response(reply) : reply.clone()
  })
}

function fakeStore(hasArticles = false) {
  return {
    hasArticles: vi.fn<CollectStore['hasArticles']>(async () => hasArticles),
    insertNew: vi.fn<CollectStore['insertNew']>(async (rows) => rows.length),
    finish: vi.fn<CollectStore['finish']>(async () => {}),
  }
}

async function run(feeds: Parameters<typeof fakeFetch>[0], store = fakeStore()) {
  const result = await collect({ fetchFn: fakeFetch(feeds), store, now })
  const rows = store.insertNew.mock.calls.flatMap(([batch]) => batch)
  return { result, rows, store, paths: rows.map((r) => new URL(r.url).pathname.slice(1)) }
}

let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  warn.mockRestore()
})

describe('저장 대상', () => {
  test('첫 실행은 48시간 이내만 저장', async () => {
    const { paths, result } = await run({ mit: rss(item('in', hoursAgo(47)), item('out', hoursAgo(49))) })
    expect(paths).toEqual(['in'])
    expect(result).toEqual({ inserted: 1, failedFeeds: [] })
  })

  test('이후 실행은 7일 이내만 저장', async () => {
    const { paths } = await run(
      { mit: rss(item('in', hoursAgo(6 * 24)), item('out', hoursAgo(8 * 24))) },
      fakeStore(true),
    )
    expect(paths).toEqual(['in'])
  })

  test('날짜만 있는 글은 그날의 끝을 기준으로 판단', async () => {
    const midnight = new Date('2026-12-25T00:00:00Z')
    const { paths } = await run({ openai: rss(item('date-only', midnight)), mit: rss(item('timed', midnight)) })
    expect(paths).toEqual(['date-only'])
  })

  test('24시간 넘게 미래인 글은 저장하지 않는다', async () => {
    const { paths } = await run({ mit: rss(item('soon', hoursAgo(-23)), item('far', hoursAgo(-25))) })
    expect(paths).toEqual(['soon'])
  })

  test('같은 주소는 피드가 같든 다르든 한 번만 저장', async () => {
    const { rows } = await run({
      techcrunch: rss(item('a', hoursAgo(1)), item('a', hoursAgo(2))),
      mit: rss(item('a', hoursAgo(3)), item('b', hoursAgo(1))),
    })
    expect(rows.map((r) => [r.source, r.url])).toEqual([
      ['techcrunch', 'https://example.com/a'],
      ['mit', 'https://example.com/b'],
    ])
  })

  test('collectedOn은 KST 날짜', async () => {
    const { rows } = await run({ mit: rss(item('a', hoursAgo(1))) })
    expect(rows[0].collectedOn).toBe('2026-12-28')
  })

  test('삽입 건수는 저장소가 알려 준 값', async () => {
    const store = fakeStore(true)
    store.insertNew.mockResolvedValue(0)
    const { result } = await run({ mit: rss(item('a', hoursAgo(1))) }, store)
    expect(result.inserted).toBe(0)
  })
})

describe('피드 요청', () => {
  test('세 피드를 User-Agent와 제한 시간을 붙여 요청한다', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetchFn = fakeFetch({})
    await collect({ fetchFn, store: fakeStore(), now })
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(Object.values(FEEDS))
    for (const [, init] of fetchFn.mock.calls) {
      expect(new Headers(init?.headers).get('user-agent')).toBe('ai-news-reader/1.0')
      expect(init?.signal).toBeInstanceOf(AbortSignal)
    }
    expect(timeout).toHaveBeenCalledWith(30_000)
    timeout.mockRestore()
  })

  test('피드 하나가 500이어도 나머지는 저장', async () => {
    const { result, paths, store } = await run({
      mit: new Response('', { status: 500 }),
      openai: rss(item('a', hoursAgo(1))),
    })
    expect(paths).toEqual(['a'])
    expect(result.failedFeeds).toEqual(['mit'])
    expect(store.finish).toHaveBeenCalledWith({ collectedAt: now.toISOString(), failedFeeds: ['mit'] })
    expect(warn).toHaveBeenCalledWith('feed mit failed: HTTP 500')
  })

  test('피드 하나가 200 HTML이어도 피드 실패로 기록', async () => {
    const { result } = await run({ openai: '<html><body>Blocked</body></html>' })
    expect(result.failedFeeds).toEqual(['openai'])
    expect(warn).toHaveBeenCalledWith('feed openai failed: not an RSS feed')
  })

  test('모두 실패하면 collectedAt은 null', async () => {
    const down = new Error('connection reset')
    const { result, store } = await run({ techcrunch: down, mit: down, openai: down })
    expect(result).toEqual({ inserted: 0, failedFeeds: ['techcrunch', 'mit', 'openai'] })
    expect(store.finish).toHaveBeenCalledWith({ collectedAt: null, failedFeeds: ['techcrunch', 'mit', 'openai'] })
    expect(warn).toHaveBeenCalledWith('feed mit failed: connection reset')
  })
})

test('저장 오류는 삼키지 않고 throw', async () => {
  const store = fakeStore()
  store.insertNew.mockRejectedValue(new Error('db down'))
  await expect(run({ mit: rss(item('a', hoursAgo(1))) }, store)).rejects.toThrow('db down')
  expect(store.finish).not.toHaveBeenCalled()
})
