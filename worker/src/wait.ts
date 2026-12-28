import { connectionProblem } from './llm.ts'
import { NetworkError } from './store.ts'

export interface Clock { now(): number; sleep(ms: number): Promise<void> }

export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

const INTERVAL_MS = 5000
const VERSION_TIMEOUT_MS = 5000

interface WaitOptions {
  budgetMs: number
  clock?: Clock
  onRetry?: () => void // 처음 다시 시도할 때 한 번
}

// check가 끝났다고 할 때까지 부른다. 시간이 다 되면 마지막 결과를 돌려준다.
async function poll<T>(check: () => Promise<{ finished: boolean; value: T }>, o: WaitOptions): Promise<T> {
  const { budgetMs, clock = realClock, onRetry } = o
  const deadline = clock.now() + budgetMs
  for (let first = true; ; first = false) {
    const { finished, value } = await check()
    const left = deadline - clock.now()
    if (finished || left <= 0) return value
    if (first) onRetry?.()
    await clock.sleep(Math.min(INTERVAL_MS, left))
  }
}

// 잠에서 깨거나 로그인한 직후에는 네트워크가 아직 없을 수 있다.
export async function retryOnNetworkError<T>(read: () => Promise<T>, o: WaitOptions): Promise<T> {
  const result = await poll<{ value: T } | { error: NetworkError }>(async () => {
    try {
      return { finished: true, value: { value: await read() } }
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error
      return { finished: false, value: { error } }
    }
  }, o)
  if ('error' in result) throw result.error
  return result.value
}

// 준비되면 null, 끝내 답이 없으면 마지막 원인을 돌려준다.
export function waitForOllama(url: string, o: WaitOptions & { fetchFn?: typeof fetch }): Promise<string | null> {
  const { fetchFn = fetch } = o
  return poll<string | null>(async () => {
    try {
      const response = await fetchFn(`${url.replace(/\/+$/, '')}/api/version`, {
        signal: AbortSignal.timeout(VERSION_TIMEOUT_MS),
      })
      if (response.ok) return { finished: true, value: null }
      return { finished: false, value: `Ollama 오류 응답(HTTP ${response.status})` }
    } catch (error) {
      return { finished: false, value: connectionProblem(error).message }
    }
  }, o)
}
