import { describe, expect, test, vi } from 'vitest'
import { NetworkError } from '../worker/src/store.ts'
import { retryOnNetworkError, waitForOllama, type Clock } from '../worker/src/wait.ts'

const BUDGET = 120_000
// 기다린 만큼 시각만 앞으로 간다.
function fakeClock() {
  let at = 0
  return { now: () => at, sleep: async (ms: number) => { at += ms } } satisfies Clock
}

describe('retryOnNetworkError', () => {
  test('네트워크가 돌아오면 이어서 읽는다', async () => {
    const read = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NetworkError('끊김')).mockRejectedValueOnce(new NetworkError('끊김')).mockResolvedValue('ok')
    const onRetry = vi.fn()
    await expect(retryOnNetworkError(read, { clock: fakeClock(), budgetMs: BUDGET, onRetry })).resolves.toBe('ok')
    expect(read).toHaveBeenCalledTimes(3)
    expect(onRetry).toHaveBeenCalledOnce()
  })

  test('2분이 지나면 마지막 오류를 던진다', async () => {
    const clock = fakeClock()
    const read = vi.fn(async () => { throw new NetworkError('끊김') })
    await expect(retryOnNetworkError(read, { clock, budgetMs: BUDGET })).rejects.toThrow('끊김')
    expect(clock.now()).toBe(BUDGET)
    expect(read.mock.calls.length).toBeGreaterThan(5)
  })

  test('그 밖의 오류는 다시 시도하지 않는다', async () => {
    const read = vi.fn(async () => { throw new Error('HTTP 401') })
    await expect(retryOnNetworkError(read, { clock: fakeClock(), budgetMs: BUDGET })).rejects.toThrow('HTTP 401')
    expect(read).toHaveBeenCalledOnce()
  })
})

describe('waitForOllama', () => {
  const refused = () => Promise.reject(
    new TypeError('fetch failed', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }),
  )

  test('/api/version이 답하면 null', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockImplementationOnce(refused).mockResolvedValue(Response.json({ version: '1' }))
    await expect(waitForOllama('http://127.0.0.1:11434/', { clock: fakeClock(), budgetMs: BUDGET, fetchFn })).resolves.toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(fetchFn.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/version')
    expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
  })

  test.each([
    ['연결 거부', refused, 'Ollama 연결 거부'],
    ['HTTP 오류', async () => new Response('', { status: 502 }), 'HTTP 502'],
  ])('2분 동안 답이 없으면 마지막 원인을 돌려준다 (%s)', async (_, fetchFn, reason) => {
    const clock = fakeClock()
    await expect(waitForOllama('http://x', { clock, budgetMs: BUDGET, fetchFn })).resolves.toContain(reason)
    expect(clock.now()).toBe(BUDGET)
  })
})
