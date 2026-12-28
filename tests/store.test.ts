import { describe, expect, test, vi } from 'vitest'
import { NetworkError, supabaseStore } from '../worker/src/store.ts'

const KEY = 'sb_secret_test123'

function setup(...replies: (() => Response)[]) {
  const calls: { method: string; path: string; query: Record<string, string>; body: unknown; headers: Headers }[] = []
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    calls.push({
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
      headers: new Headers(init?.headers),
    })
    return (replies[calls.length - 1] ?? replies.at(-1) ?? (() => new Response(null, { status: 204 })))()
  })
  return { store: supabaseStore('https://p.supabase.co', KEY, fetchFn), calls }
}
const json = (value: unknown) => () => Response.json(value)
const count = (n: number) => () => new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } })

describe('supabaseStore', () => {
  test('touch', async () => {
    const { store, calls } = setup()
    await store.touch()
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/rest/v1/app_status', query: { id: 'eq.1' } })
    expect(Date.parse((calls[0].body as { worker_last_seen_at: string }).worker_last_seen_at)).not.toBeNaN()
    expect(calls[0].headers.get('apikey')).toBe(KEY)
  })

  test('pending은 최신순으로 읽어 이름을 바꾼다', async () => {
    const { store, calls } = setup(json([{
      id: 1, source: 'mit', url: 'u', title_original: 't', feed_text: 'f', published_at: 'p', collected_on: 'c', attempts: 2,
    }]))
    await expect(store.pending()).resolves.toEqual([
      { id: 1, source: 'mit', url: 'u', title: 't', feedText: 'f', publishedAt: 'p', collectedOn: 'c', attempts: 2 },
    ])
    expect(calls[0]).toMatchObject({
      method: 'GET',
      path: '/rest/v1/articles',
      query: {
        select: 'id,source,url,title_original,feed_text,published_at,collected_on,attempts',
        status: 'eq.pending',
        order: 'collected_on.desc,published_at.desc',
        limit: '1000',
      },
    })
  })

  test('usedByDay는 행을 읽지 않고 정확한 개수를 센다', async () => {
    const { store, calls } = setup(count(14), count(2), count(1200), count(0))
    await expect(store.usedByDay(['2026-12-28', '2026-12-27'])).resolves.toEqual({
      '2026-12-28': { news: 14, info: 2 }, '2026-12-27': { news: 1200, info: 0 },
    })
    expect(calls[0]).toMatchObject({
      method: 'HEAD',
      path: '/rest/v1/articles',
      query: {
        select: 'id,stories!inner(kind)', collected_on: 'eq.2026-12-28', status: 'in.(done,failed)', 'stories.kind': 'eq.news',
      },
    })
    expect(calls[0].headers.get('prefer')).toContain('count=exact')
    expect(calls[1].query['stories.kind']).toBe('eq.info')
    expect(calls[2].query.collected_on).toBe('eq.2026-12-27')
  })

  test('개수를 받지 못하면 오류', async () => {
    const { store } = setup(() => new Response(null, { status: 200 }))
    await expect(store.usedByDay(['2026-12-28'])).rejects.toThrow('DB')
  })

  test('skip은 대기 중인 행만 바꾸고 피드 글을 지운다', async () => {
    const { store, calls } = setup()
    await store.skip([3, 4])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      path: '/rest/v1/articles',
      query: { id: 'in.(3,4)', status: 'eq.pending' },
      body: { status: 'skipped', feed_text: '' },
    })
  })

  test('skip은 많은 id를 나눠 보낸다', async () => {
    const { store, calls } = setup()
    await store.skip(Array.from({ length: 450 }, (_, i) => i))
    expect(calls.map((c) => c.query.id.split(',').length)).toEqual([200, 200, 50])
  })

  test('candidates는 수집일이 최근인 소식부터 읽는다', async () => {
    const { store, calls } = setup(json([
      { id: 9, title_ko: '제목', lines: ['첫 줄', '둘', '셋'], articles: [{ title_original: 'A' }, { title_original: 'B' }] },
    ]))
    await expect(store.candidates('2027-01-02', 'info')).resolves.toEqual([
      { storyId: 9, titleKo: '제목', firstLine: '첫 줄', originalTitles: ['A', 'B'] },
    ])
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/rest/v1/stories' })
    expect(calls[0].query).toMatchObject({
      select: 'id,title_ko,lines,articles(title_original)',
      basis: 'neq.failed',
      kind: 'eq.info',
      order: 'collected_on.desc,id.desc',
    })
  })

  test('candidates는 수집일 앞뒤 3일을 본다', async () => {
    const urls: string[] = []
    const store = supabaseStore('https://p.supabase.co', KEY, async (input) => {
      urls.push(String(input))
      return Response.json([])
    })
    await store.candidates('2027-01-02', 'info')
    expect(new URL(urls[0]).searchParams.getAll('collected_on')).toEqual(['gte.2026-12-30', 'lte.2027-01-05'])
  })

  test('서버에 닿지 못한 오류만 NetworkError', async () => {
    vi.useFakeTimers()
    try {
      const offline = supabaseStore('https://p.supabase.co', KEY, async () => { throw new TypeError('fetch failed') })
      const failed = expect(offline.pending()).rejects.toThrow(NetworkError)
      await vi.runAllTimersAsync()
      await failed
    } finally {
      vi.useRealTimers()
    }
    for (const status of [401, 404, 500]) {
      const { store } = setup(() => Response.json({ message: 'x' }, { status }))
      const error = await store.pending().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(NetworkError)
    }
  })

  test('attach', async () => {
    const { store, calls } = setup()
    await store.attach(1, 9)
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      path: '/rest/v1/articles',
      query: { id: 'eq.1', status: 'eq.pending' },
      body: { status: 'done', story_id: 9, feed_text: '' },
    })
  })

  test('saveStory는 save_story를 부른다', async () => {
    const { store, calls } = setup(json(11))
    await store.saveStory(1, { titleKo: 'Title', lines: [], basis: 'failed', model: 'm', kind: 'info' })
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/rest/v1/rpc/save_story',
      body: { p_article_id: 1, p_title_ko: 'Title', p_lines: [], p_basis: 'failed', p_model: 'm', p_kind: 'info' },
    })
  })

  test('addAttempt는 읽은 값에 1을 더해 저장하고 돌려준다', async () => {
    const { store, calls } = setup(json({ attempts: 2 }), json({ attempts: 3 }))
    await expect(store.addAttempt(1)).resolves.toBe(3)
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/rest/v1/articles', query: { select: 'attempts', id: 'eq.1' } })
    expect(calls[1]).toMatchObject({
      method: 'PATCH',
      path: '/rest/v1/articles',
      query: { id: 'eq.1', status: 'eq.pending', select: 'attempts' },
      body: { attempts: 3 },
    })
  })

  test.each([
    ['touch', (s: ReturnType<typeof setup>['store']) => s.touch()],
    ['pending', (s: ReturnType<typeof setup>['store']) => s.pending()],
    ['usedByDay', (s: ReturnType<typeof setup>['store']) => s.usedByDay(['2026-12-28'])],
    ['skip', (s: ReturnType<typeof setup>['store']) => s.skip([1])],
    ['candidates', (s: ReturnType<typeof setup>['store']) => s.candidates('2026-12-28', 'news')],
    ['attach', (s: ReturnType<typeof setup>['store']) => s.attach(1, 2)],
    ['saveStory', (s: ReturnType<typeof setup>['store']) => s.saveStory(1, { titleKo: 't', lines: [], basis: 'failed', model: 'm', kind: 'news' })],
    ['addAttempt', (s: ReturnType<typeof setup>['store']) => s.addAttempt(1)],
  ])('%s의 DB 오류는 키를 가린 짧은 메시지로 던진다', async (name, call) => {
    const { store } = setup(() => Response.json({ code: '42501', message: `denied ${KEY} ${'x'.repeat(500)}` }, { status: 401 }))
    const error = (await call(store).then(() => null, (e: unknown) => e)) as Error
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toContain(`DB ${name} 실패`)
    expect(error.message).not.toContain('sb_secret')
    expect(error.message.length).toBeLessThan(300)
  })
})
