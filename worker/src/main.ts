import { fileURLToPath } from 'node:url'
import { loadText } from './extract.ts'
import { ollama } from './llm.ts'
import { acquireLock } from './lock.ts'
import { run } from './process.ts'
import { supabaseStore } from './store.ts'

const LOCK_PATH = fileURLToPath(new URL('../.lock', import.meta.url))

const log = (message: string) => console.log(`${new Date().toLocaleString('sv-SE')} ${message}`)

async function main(): Promise<void> {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, OLLAMA_MODEL, OLLAMA_URL } = process.env
  const missing = Object.entries({ SUPABASE_URL, SUPABASE_SECRET_KEY, OLLAMA_MODEL })
    .flatMap(([name, value]) => (value ? [] : [name]))
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !OLLAMA_MODEL) {
    log(`환경 변수가 없다: ${missing.join(', ')}`)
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
    const result = await run({
      store: supabaseStore(SUPABASE_URL, SUPABASE_SECRET_KEY),
      gen: ollama({ url: OLLAMA_URL || 'http://127.0.0.1:11434', model: OLLAMA_MODEL }),
      model: OLLAMA_MODEL,
      load: loadText,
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
  const key = process.env.SUPABASE_SECRET_KEY
  let message = error instanceof Error ? error.message : String(error)
  if (key) message = message.replaceAll(key, '[키]')
  log(`오류: ${message.slice(0, 300)}`)
  process.exitCode = 1
}
