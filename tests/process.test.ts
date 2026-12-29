import { describe, expect, test, vi } from 'vitest'
import { LlmStalledError, LlmUnavailableError, type Generate } from '../worker/src/llm.ts'
import { run } from '../worker/src/process.ts'
import { articleProbe } from '../worker/src/summarize.ts'
import type { Kind } from '../worker/src/classify.ts'
import type { Candidate, PendingArticle, Store, Used } from '../worker/src/store.ts'

const summary = { titleKo: '새 모델 공개', lines: ['공개했다.', '빨라졌다.', '출시했다.'] }
const article = (id: number, over: Partial<PendingArticle> = {}): PendingArticle => ({
  id, source: 'techcrunch', url: `https://e.com/${id}`, title: `Title ${id}`, feedText: 'feed', attempts: 0,
  collectedOn: '2026-12-28', publishedAt: `2026-12-28T00:00:${String(60 - id).padStart(2, '0')}+00:00`, ...over,
})

function memory(articles: PendingArticle[], stories: Candidate[] = [], used: Used = {}) {
  const pending = new Map(articles.map((a) => [a.id, { ...a }]))
  const saved: { articleId: number; s: Parameters<Store['saveStory']>[1] }[] = []
  const attached: [number, number][] = []
  const skipped: number[] = []
  const candidates = stories.map((c) => ({ ...c, kind: 'news' as Kind }))
  const store = {
    touch: vi.fn(async () => {}),
    pending: async () => [...pending.values()].map((a) => ({ ...a })),
    usedByDay: async () => structuredClone(used),
    skip: async (ids: number[]) => { for (const id of ids) { skipped.push(id); pending.delete(id) } },
    candidates: vi.fn(async (_collectedOn: string, kind: Kind) => candidates.filter((c) => c.kind === kind)),
    attach: async (articleId: number, storyId: number) => { attached.push([articleId, storyId]); pending.delete(articleId) },
    saveStory: async (articleId: number, s: Parameters<Store['saveStory']>[1]) => {
      saved.push({ articleId, s })
      candidates.push({ storyId: 100 + articleId, titleKo: s.titleKo, firstLine: s.lines[0] ?? '', originalTitles: [], kind: s.kind })
      pending.delete(articleId)
    },
    addAttempt: vi.fn(async (id: number) => ++pending.get(id)!.attempts),
  } satisfies Store
  return { store, pending, saved, attached, skipped }
}

const TEXT = '모델이 충분히 요약할 만큼 긴 본문이다. '.repeat(3)
const NOW = new Date('2026-12-28T00:00:00Z')
const load = async () => ({ text: TEXT, basis: 'body' as const })
const isDedupe = (req: { system: string }) => req.system.includes('같은 사건')
// 판정 요청에는 same, 요약 요청에는 summary를 돌려준다.
const isClassify = (req: { system: string }) => req.system.includes('분류한다')
const NEWS = { kind: 'news', confident: true }
const model = (same: number | null = null, kindOf: (user: string) => Kind = () => 'news'): Generate => async (req) =>
  isClassify(req) ? { kind: kindOf(req.user), confident: true } : isDedupe(req) ? { storyId: same, confident: same !== null } : summary
const healthy = async () => {}
const go = (store: Store, gen: Generate, over: Partial<Parameters<typeof run>[0]> = {}) =>
  run({ store, gen, probe: healthy, model: 'm', load, now: NOW, ...over })

describe('run', () => {
  test('실패하면 어느 기사가 몇 번째 실패인지 로그에 남긴다', async () => {
    const log = vi.fn()
    const m = memory([article(1, { title: `Long\n title ${'x'.repeat(200)}`, attempts: 1 }), article(2)])
    const broken: Generate = async () => { throw new SyntaxError('잘린 답') }
    await go(m.store, broken, { log })
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      `기사 1 [techcrunch] ${`Long title ${'x'.repeat(200)}`.slice(0, 80)}… 처리 실패(2/3): JSON 형식이어야 한다`,
      '기사 2 [techcrunch] Title 2 처리 실패(1/3): JSON 형식이어야 한다',
    ])
  })

  test('모델 문제로 멈추면 어느 기사를 처리하다 멈췄는지 로그에 남긴다', async () => {
    const log = vi.fn()
    const off: Generate = async () => { throw new LlmUnavailableError('꺼짐') }
    await go(memory([article(1), article(2)]).store, off, { log })
    expect(log.mock.calls).toEqual([['기사 1 [techcrunch] Title 1 처리 중 멈춤. 실패로 세지 않는다']])
  })

  test('읽을 글이 없는 기사도 이름을 남긴다', async () => {
    const log = vi.fn()
    await go(memory([article(1)]).store, model(), { log, load: async () => ({ text: '', basis: 'excerpt' }) })
    expect(log.mock.calls).toEqual([['기사 1 [techcrunch] Title 1 처리 실패: 읽을 수 있는 글이 없다']])
  })

  test('새 사건은 요약을 저장', async () => {
    const m = memory([article(1)])
    await expect(go(m.store, model())).resolves.toEqual({ done: 1, attached: 0, failed: 0, stopped: false })
    expect(m.saved).toEqual([{ articleId: 1, s: { ...summary, basis: 'body', model: 'm', kind: 'news' } }])
  })

  test('같은 사건은 링크만 추가하고 요약하지 않는다', async () => {
    const m = memory([article(1)], [{ storyId: 5, titleKo: '기존', firstLine: '있었다.', originalTitles: [] }])
    const gen = vi.fn(model(5))
    await expect(go(m.store, gen)).resolves.toMatchObject({ done: 0, attached: 1 })
    expect(m.attached).toEqual([[1, 5]])
    expect(m.saved).toEqual([])
    expect(gen.mock.calls.filter(([req]) => !isClassify(req))).toHaveLength(1)
  })

  test('같은 실행에서 먼저 저장한 소식도 비교 대상이 된다', async () => {
    const m = memory([article(1), article(2)])
    await expect(go(m.store, model(101))).resolves.toMatchObject({ done: 1, attached: 1 })
    expect(m.attached).toEqual([[2, 101]])
  })

  test('뉴스와 정보글은 묶지 않고 따로 저장한다', async () => {
    const m = memory([article(1), article(2), article(3)])
    // 모델은 늘 첫 소식(101)과 같은 사건이라고 답한다. 2번만 정보글이다.
    const gen = model(101, (user) => (user.includes('Title 2') ? 'info' : 'news'))
    await expect(go(m.store, gen)).resolves.toMatchObject({ done: 2, attached: 1 })
    expect(m.saved.map(({ articleId, s }) => [articleId, s.kind])).toEqual([[1, 'news'], [2, 'info']])
    expect(m.attached).toEqual([[3, 101]])
  })

  test('이미 있는 소식에 묶인 기사는 하루 한도를 쓰지 않는다', async () => {
    const existing = [{ storyId: 5, titleKo: '기존', firstLine: '있었다.', originalTitles: [] }]
    const m = memory([article(1), article(2), article(3)], existing, { '2026-12-28': { news: 14, info: 0 } })
    const gen: Generate = async (req) => {
      if (isClassify(req)) return NEWS
      return isDedupe(req) ? { storyId: 5, confident: req.user.includes('Title 1') } : summary
    }
    await expect(go(m.store, gen)).resolves.toMatchObject({ done: 1, attached: 1 })
    expect(m.attached).toEqual([[1, 5]])
    expect(m.saved.map(({ articleId }) => articleId)).toEqual([2])
    expect(m.skipped).toEqual([3])
  })

  test('뉴스가 다 차도 정보글은 5건까지 요약한다', async () => {
    const list = Array.from({ length: 9 }, (_, i) => article(i + 1))
    const m = memory(list, [], { '2026-12-28': { news: 14, info: 0 } })
    const gen = model(null, (user) => (/Title [12]\b/.test(user) ? 'news' : 'info'))
    await expect(go(m.store, gen)).resolves.toMatchObject({ done: 6 })
    expect(m.saved.map(({ articleId }) => articleId)).toEqual([1, 3, 4, 5, 6, 7])
    expect(m.skipped).toEqual([2, 8, 9])
  })

  test('분류에 세 번 실패하면 매체의 기본 분류로 실패를 남긴다', async () => {
    const m = memory([article(1, { attempts: 2, source: 'openai' })])
    const gen: Generate = async () => { throw new LlmStalledError('멈춤') }
    await expect(go(m.store, gen)).resolves.toMatchObject({ failed: 1, stopped: false })
    expect(m.saved[0].s).toMatchObject({ basis: 'failed', kind: 'news' })
  })

  test('분류하다 Ollama가 꺼지면 시도 횟수를 늘리지 않고 멈춘다', async () => {
    const m = memory([article(1)])
    const gen: Generate = async () => { throw new LlmUnavailableError('꺼짐') }
    await expect(go(m.store, gen)).resolves.toMatchObject({ stopped: true, reason: '꺼짐' })
    expect(m.store.addAttempt).not.toHaveBeenCalled()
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
    expect(m.saved).toEqual([{ articleId: 1, s: { titleKo: 'Title 1', lines: [], basis: 'failed', model: 'm', kind: 'news' } }])
  })

  const failing = (error: Error, onDedupe = false): Generate => async (req) => {
    if (isClassify(req)) return NEWS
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

  const stalled = new LlmStalledError('Ollama 오류 응답(HTTP 500): boom')

  test.each([['요약', false], ['같은 사건 판정', true]])(
    '모델이 멈춰도 확인 요청이 되면 그 기사만 1회 세고 계속한다 (%s)',
    async (_, onDedupe) => {
      const m = memory([article(1), article(2)], existing)
      const gen: Generate = async (req) => {
        if (isClassify(req)) return NEWS
        if (req.user.includes('Title 1') && isDedupe(req) === onDedupe) throw stalled
        return model()(req)
      }
      const probe = vi.fn(healthy)
      await expect(go(m.store, gen, { probe })).resolves.toEqual({ done: 1, attached: 0, failed: 0, stopped: false })
      expect(probe).toHaveBeenCalledOnce()
      expect(m.store.addAttempt.mock.calls).toEqual([[1]])
      expect(m.saved.map((s) => s.articleId)).toEqual([2])
    },
  )

  test('확인 요청도 실패하면 시도 횟수를 늘리지 않고 멈추며, 두 원인을 모두 알린다', async () => {
    const m = memory([article(1, { attempts: 2 }), article(2)])
    const probe = async () => { throw new LlmUnavailableError('Ollama 연결 거부') }
    const result = await go(m.store, failing(stalled), { probe })
    expect(result).toMatchObject({ failed: 0, stopped: true })
    expect(result.reason).toContain('HTTP 500')
    expect(result.reason).toContain('Ollama 연결 거부')
    expect(m.store.addAttempt).not.toHaveBeenCalled()
    expect([...m.pending.keys()]).toEqual([1, 2])
  })

  test('짧은 요청에만 답하는 느린 모델이면 시도 횟수를 늘리지 않고 멈춘다', async () => {
    const m = memory([article(1, { attempts: 2 }), article(2)])
    const slow: Generate = async (req) => {
      if (req.user.length > 1000) throw new LlmStalledError('Ollama 응답 시간 초과')
      return model()(req)
    }
    const long = async () => ({ text: TEXT.repeat(50), basis: 'body' as const })
    const result = await go(m.store, slow, { load: long, probe: articleProbe(slow) })
    expect(result).toMatchObject({ failed: 0, stopped: true })
    expect(m.store.addAttempt).not.toHaveBeenCalled()
    expect([...m.pending.keys()]).toEqual([1, 2])
  })

  test('연결 거부처럼 원인이 분명하면 확인 요청을 보내지 않는다', async () => {
    const probe = vi.fn(healthy)
    await go(memory([article(1)]).store, failing(new LlmUnavailableError('꺼짐')), { probe })
    expect(probe).not.toHaveBeenCalled()
  })

  test('확인 요청이 되는 세 번째 실패는 failed로 저장하고 계속한다', async () => {
    const m = memory([article(1, { attempts: 2 })])
    await expect(go(m.store, failing(stalled))).resolves.toMatchObject({ failed: 1, stopped: false })
    expect(m.saved[0].s.basis).toBe('failed')
  })

  test.each(['candidates', 'saveStory', 'attach'] as const)('%s의 DB 오류는 던지고 시도 횟수에 넣지 않는다', async (method) => {
    const m = memory([article(1)], existing)
    const broken = { ...m.store, [method]: async () => { throw new Error('DB 오류') } }
    await expect(go(broken, model(method === 'attach' ? 5 : null))).rejects.toThrow('DB 오류')
    expect(m.store.addAttempt).not.toHaveBeenCalled()
  })

  test('저장하는 글에서 NUL 문자를 지운다', async () => {
    const m = memory([article(1)])
    await go(m.store, async (req) => (isClassify(req) ? NEWS : { titleKo: '새\0 모델', lines: summary.lines }))
    expect(m.saved[0].s.titleKo).toBe('새 모델')
  })

  test('같은 사건 후보는 기사의 수집일로 찾는다', async () => {
    const m = memory([article(1), article(2, { collectedOn: '2026-12-26' })])
    await go(m.store, model())
    expect(m.store.candidates.mock.calls).toEqual([['2026-12-28', 'news'], ['2026-12-26', 'news']])
  })

  test('KST 오늘을 기준으로 앱에 안 보이는 날짜의 기사는 요약하지 않고 skip한다', async () => {
    const m = memory([article(1, { collectedOn: '2026-12-22' }), article(2, { collectedOn: '2026-12-23' })])
    // KST 12월 29일 00:00
    await expect(go(m.store, model(), { now: new Date('2026-12-28T15:00:00Z') })).resolves.toMatchObject({ done: 1 })
    expect(m.skipped).toEqual([1])
  })

  test.each([['', 0], [`  ${'가'.repeat(39)}\n `, 0], ['가'.repeat(40), 1]])(
    '읽을 글이 40자 미만이면 모델에 묻지 않고 바로 failed로 저장한다 (%#)',
    async (text, done) => {
      const m = memory([article(1)], existing)
      const gen = vi.fn(model())
      const result = await go(m.store, gen, { load: async () => ({ text, basis: 'excerpt' }) })
      expect(result).toEqual({ done, attached: 0, failed: 1 - done, stopped: false })
      if (done) return
      expect(gen).not.toHaveBeenCalled()
      expect(m.store.addAttempt).not.toHaveBeenCalled()
      expect(m.saved).toEqual([{ articleId: 1, s: { titleKo: 'Title 1', lines: [], basis: 'failed', model: 'm', kind: 'news' } }])
    },
  )
})

describe('실행 신호(touch)', () => {
  test('대기 기사가 없으면 바로 남기고, 모델을 기다리지 않는다', async () => {
    const m = memory([])
    const modelReady = vi.fn(async () => null)
    await expect(go(m.store, model(), { modelReady })).resolves.toEqual({ done: 0, attached: 0, failed: 0, stopped: false })
    expect(m.store.touch).toHaveBeenCalledOnce()
    expect(modelReady).not.toHaveBeenCalled()
  })

  test('요약, 연결, 최종 실패를 저장한 뒤에만 남긴다', async () => {
    const m = memory([article(1), article(2), article(3, { attempts: 2 }), article(4)])
    const gen: Generate = async (req) => {
      if (isClassify(req)) return NEWS
      if (req.user.includes('Title 3') || req.user.includes('Title 4')) return {}
      return isDedupe(req) ? { storyId: 101, confident: true } : summary
    }
    const events: string[] = []
    m.store.touch.mockImplementation(async () => { events.push('touch') })
    const result = await go(m.store, gen, { load: async (url) => { events.push(url.slice(-1)); return load() } })
    expect(result).toMatchObject({ done: 1, attached: 1, failed: 1 })
    expect(events).toEqual(['1', 'touch', '2', 'touch', '3', 'touch', '4'])
  })

  test('Ollama가 꺼져 있거나 건너뛰기만 했으면 남기지 않는다', async () => {
    const off = memory([article(1)])
    await go(off.store, async () => { throw new LlmUnavailableError('꺼짐') })
    expect(off.store.touch).not.toHaveBeenCalled()
    const old = memory([article(1, { collectedOn: '2026-12-01' })])
    await go(old.store, model())
    expect(old.skipped).toEqual([1])
    expect(old.store.touch).not.toHaveBeenCalled()
  })

  test('모델이 준비되지 않으면 기사를 건드리지 않고 멈춘다', async () => {
    const m = memory([article(1)])
    const gen = vi.fn(model())
    const result = await go(m.store, gen, { modelReady: async () => 'Ollama 연결 거부' })
    expect(result).toEqual({ done: 0, attached: 0, failed: 0, stopped: true, reason: 'Ollama 연결 거부' })
    expect(gen).not.toHaveBeenCalled()
    expect(m.store.touch).not.toHaveBeenCalled()
  })
})
