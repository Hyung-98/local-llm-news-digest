import { describe, expect, test, vi } from 'vitest'
import { LlmStalledError, LlmUnavailableError, type Generate } from '../worker/src/llm.ts'
import { run } from '../worker/src/process.ts'
import type { Candidate, PendingArticle, Store } from '../worker/src/store.ts'

const summary = { titleKo: '새 모델 공개', lines: ['공개했다.', '빨라졌다.', '출시했다.'] }
const article = (id: number, over: Partial<PendingArticle> = {}): PendingArticle => ({
  id, url: `https://e.com/${id}`, title: `Title ${id}`, feedText: 'feed', attempts: 0,
  collectedOn: '2026-12-28', publishedAt: `2026-12-28T00:00:${String(60 - id).padStart(2, '0')}+00:00`, ...over,
})

function memory(articles: PendingArticle[], stories: Candidate[] = []) {
  const pending = new Map(articles.map((a) => [a.id, { ...a }]))
  const saved: { articleId: number; s: Parameters<Store['saveStory']>[1] }[] = []
  const attached: [number, number][] = []
  const skipped: number[] = []
  const candidates = [...stories]
  const store = {
    touch: vi.fn(async () => {}),
    pending: async () => [...pending.values()].map((a) => ({ ...a })),
    usedByDay: async () => ({}),
    skip: async (ids: number[]) => { for (const id of ids) { skipped.push(id); pending.delete(id) } },
    candidates: async () => [...candidates],
    attach: async (articleId: number, storyId: number) => { attached.push([articleId, storyId]); pending.delete(articleId) },
    saveStory: async (articleId: number, s: Parameters<Store['saveStory']>[1]) => {
      saved.push({ articleId, s })
      candidates.push({ storyId: 100 + articleId, titleKo: s.titleKo, firstLine: s.lines[0] ?? '', originalTitles: [] })
      pending.delete(articleId)
    },
    addAttempt: vi.fn(async (id: number) => ++pending.get(id)!.attempts),
  } satisfies Store
  return { store, pending, saved, attached, skipped }
}

const load = async () => ({ text: '본문', basis: 'body' as const })
const isDedupe = (req: { system: string }) => req.system.includes('같은 사건')
// 판정 요청에는 same, 요약 요청에는 summary를 돌려준다.
const model = (same: number | null = null): Generate => async (req) =>
  isDedupe(req) ? { storyId: same, confident: same !== null } : summary
const go = (store: Store, gen: Generate) => run({ store, gen, model: 'm', load })

describe('run', () => {
  test('새 사건은 요약을 저장', async () => {
    const m = memory([article(1)])
    await expect(go(m.store, model())).resolves.toEqual({ done: 1, attached: 0, failed: 0, stopped: false })
    expect(m.saved).toEqual([{ articleId: 1, s: { ...summary, basis: 'body', model: 'm' } }])
  })

  test('같은 사건은 링크만 추가하고 요약하지 않는다', async () => {
    const m = memory([article(1)], [{ storyId: 5, titleKo: '기존', firstLine: '있었다.', originalTitles: [] }])
    const gen = vi.fn(model(5))
    await expect(go(m.store, gen)).resolves.toMatchObject({ done: 0, attached: 1 })
    expect(m.attached).toEqual([[1, 5]])
    expect(m.saved).toEqual([])
    expect(gen).toHaveBeenCalledTimes(1)
  })

  test('같은 실행에서 먼저 저장한 소식도 비교 대상이 된다', async () => {
    const m = memory([article(1), article(2)])
    await expect(go(m.store, model(101))).resolves.toMatchObject({ done: 1, attached: 1 })
    expect(m.attached).toEqual([[2, 101]])
  })

  test('15건을 넘는 기사는 skip한다', async () => {
    const m = memory(Array.from({ length: 16 }, (_, i) => article(i + 1)))
    await expect(go(m.store, model())).resolves.toMatchObject({ done: 15 })
    expect(m.skipped).toEqual([16])
  })

  const badFor = (title: string): Generate => async (req) =>
    req.user.includes(title) ? { titleKo: 'bad', lines: [] } : model()(req)

  test('요약 실패는 시도 횟수를 늘리고 다음 기사로 넘어간다', async () => {
    const m = memory([article(1), article(2)])
    await expect(go(m.store, badFor('Title 1'))).resolves.toEqual({ done: 1, attached: 0, failed: 0, stopped: false })
    expect(m.pending.get(1)?.attempts).toBe(1)
    expect(m.saved.map((s) => s.articleId)).toEqual([2])
  })

  test('세 번째 실패는 원제, 빈 줄, basis failed로 저장', async () => {
    const m = memory([article(1, { attempts: 2 })])
    await expect(go(m.store, badFor('Title 1'))).resolves.toMatchObject({ failed: 1 })
    expect(m.saved).toEqual([{ articleId: 1, s: { titleKo: 'Title 1', lines: [], basis: 'failed', model: 'm' } }])
  })

  const failing = (error: Error, onDedupe = false): Generate => async (req) => {
    if (isDedupe(req) === onDedupe) throw error
    return model()(req)
  }
  const existing = [{ storyId: 5, titleKo: '기존', firstLine: '있었다.', originalTitles: [] }]

  test.each([['요약', false], ['같은 사건 판정', true]])(
    'Ollama가 꺼져 있으면 시도 횟수를 늘리지 않고 멈춘다 (%s)',
    async (_, onDedupe) => {
      const m = memory([article(1), article(2)], existing)
      const result = await go(m.store, failing(new LlmUnavailableError('꺼짐'), onDedupe))
      expect(result).toEqual({ done: 0, attached: 0, failed: 0, stopped: true, reason: '꺼짐' })
      expect(m.store.addAttempt).not.toHaveBeenCalled()
      expect([...m.pending.keys()]).toEqual([1, 2])
    },
  )

  test.each([['요약', false], ['같은 사건 판정', true]])(
    '시간 초과나 5xx는 그 기사만 1회 세고 멈춘다 (%s)',
    async (_, onDedupe) => {
      const m = memory([article(1), article(2)], existing)
      const result = await go(m.store, failing(new LlmStalledError('시간 초과'), onDedupe))
      expect(result).toMatchObject({ failed: 0, stopped: true, reason: '시간 초과' })
      expect(m.store.addAttempt.mock.calls).toEqual([[1]])
      expect([...m.pending.keys()]).toEqual([1, 2])
    },
  )

  test('시간 초과가 세 번째면 failed로 저장하고 멈춘다', async () => {
    const m = memory([article(1, { attempts: 2 }), article(2)])
    const result = await go(m.store, failing(new LlmStalledError('시간 초과')))
    expect(result).toMatchObject({ failed: 1, stopped: true })
    expect(m.saved[0].s.basis).toBe('failed')
    expect([...m.pending.keys()]).toEqual([2])
  })

  test.each(['candidates', 'saveStory', 'attach'] as const)('%s의 DB 오류는 던지고 시도 횟수에 넣지 않는다', async (method) => {
    const m = memory([article(1)], existing)
    m.store[method] = async () => { throw new Error('DB 오류') }
    await expect(go(m.store, model(method === 'attach' ? 5 : null))).rejects.toThrow('DB 오류')
    expect(m.store.addAttempt).not.toHaveBeenCalled()
  })

  test('저장하는 글에서 NUL 문자를 지운다', async () => {
    const m = memory([article(1)])
    await go(m.store, async () => ({ titleKo: '새\0 모델', lines: summary.lines }))
    expect(m.saved[0].s.titleKo).toBe('새 모델')
  })

  test('대기 기사가 없어도 touch는 호출된다', async () => {
    const m = memory([])
    await expect(go(m.store, model())).resolves.toEqual({ done: 0, attached: 0, failed: 0, stopped: false })
    expect(m.store.touch).toHaveBeenCalledOnce()
  })

  test('긴 실행이 멈춘 것으로 보이지 않게 기사마다 먼저 touch한다', async () => {
    const m = memory([article(1), article(2)])
    const events: string[] = []
    m.store.touch.mockImplementation(async () => { events.push('touch') })
    await run({
      store: m.store, gen: model(), model: 'm',
      load: async (url) => { events.push(url); return load() },
    })
    expect(events).toEqual(['touch', 'touch', 'https://e.com/1', 'touch', 'https://e.com/2'])
  })
})
