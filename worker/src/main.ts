import { fileURLToPath } from 'node:url'
import { loadText } from './extract.ts'
import { ollama } from './llm.ts'
import { acquireLock } from './lock.ts'
import { run } from './process.ts'
import { supabaseStore } from './store.ts'
import { articleProbe } from './summarize.ts'
import { retryOnNetworkError, waitForOllama } from './wait.ts'

// WORKER_TEST_… 는 tests/main.test.ts에서만 쓴다.
const LOCK_PATH = process.env.WORKER_TEST_LOCK || fileURLToPath(new URL('../.lock', import.meta.url))
const WAIT_MS = Number(process.env.WORKER_TEST_WAIT_MS ?? 2 * 60_000)

const env = (name: string) => (process.env[name] ?? '').trim()
const SUPABASE_URL = env('SUPABASE_URL').replace(/\/+$/, '')
const SUPABASE_SECRET_KEY = env('SUPABASE_SECRET_KEY')
const OLLAMA_MODEL = env('OLLAMA_MODEL')
const OLLAMA_URL = env('OLLAMA_URL') || 'http://127.0.0.1:11434'

const log = (message: string) => console.log(`${new Date().toLocaleString('sv-SE')} ${message}`)

// 값은 알리지 않고 이름만 알린다.
function envProblem(): string | null {
  const names = (values: Record<string, string>, bad: (value: string) => boolean) =>
    Object.entries(values).flatMap(([name, value]) => (bad(value) ? [name] : [])).join(', ')
  const missing = names({ SUPABASE_URL, SUPABASE_SECRET_KEY, OLLAMA_MODEL }, (value) => !value)
  if (missing) return `환경 변수가 없다: ${missing}`
  const broken = names({ SUPABASE_URL, SUPABASE_SECRET_KEY }, (value) => /\s/.test(value))
  return broken ? `환경 변수 값 안에 공백이나 줄바꿈이 있다: ${broken}` : null
}

async function main(): Promise<void> {
  const problem = envProblem()
  if (problem) {
    log(problem)
    process.exitCode = 1
    return
  }

  const release = acquireLock(LOCK_PATH)
  if (!release) {
    log('다른 실행이 진행 중이라 끝낸다')
    return
  }
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
    process.on(signal, () => {
      release()
      process.exit(code)
    })
  }

  try {
    const store = supabaseStore(SUPABASE_URL, SUPABASE_SECRET_KEY)
    const llm = { url: OLLAMA_URL, model: OLLAMA_MODEL }
    const gen = ollama(llm)
    const waiting = (name: string) => ({ budgetMs: WAIT_MS, onRetry: () => log(`${name} 연결을 기다린다`) })
    const result = await run({
      // run은 pending을 가장 먼저 읽는다.
      store: { ...store, pending: () => retryOnNetworkError(store.pending, waiting('Supabase')) },
      gen,
      probe: articleProbe(gen),
      model: OLLAMA_MODEL,
      load: loadText,
      modelReady: () => waitForOllama(OLLAMA_URL, waiting('Ollama')),
      log,
    })
    const stop = result.stopped
      ? ` · Ollama를 쓸 수 없어 중단, 남은 기사는 다음 실행에서 처리한다: ${result.reason}`
      : ''
    log(`완료 ${result.done}건, 연결 ${result.attached}건, 실패 ${result.failed}건${stop}`)
  } finally {
    release()
  }
}

try {
  await main()
} catch (error) {
  let message = error instanceof Error ? error.message : String(error)
  if (SUPABASE_SECRET_KEY) message = message.replaceAll(SUPABASE_SECRET_KEY, '[키]')
  log(`오류: ${message.slice(0, 300)}`)
  process.exitCode = 1
}
