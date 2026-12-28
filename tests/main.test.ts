import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const KEY = 'sb_secret_test123'
const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
const row = {
  id: 1, url: 'http://127.0.0.1:9/a', title_original: 'T', feed_text: 'f'.repeat(100),
  published_at: new Date().toISOString(), collected_on: today, attempts: 0,
}

let dir: string
let server: Server
let url: string
let pending: unknown[]
let failWith: number | null
let closedUrl: string // 아무도 듣지 않는 주소
let requests: { line: string; apikey: unknown }[]

async function listen(on: Server): Promise<string> {
  await new Promise<void>((done) => on.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(on.address() as AddressInfo).port}`
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'main-'))
  pending = []
  failWith = null
  requests = []
  server = createServer((req, res) => {
    requests.push({ line: `${req.method} ${req.url?.split('?')[0]}`, apikey: req.headers.apikey })
    res.setHeader('content-type', 'application/json')
    if (failWith) {
      res.statusCode = failWith
      return res.end(JSON.stringify({ code: 'X', message: `denied ${String(req.headers.apikey)}` }))
    }
    if (req.method === 'HEAD') return res.setHeader('content-range', '*/0').end()
    if (req.method === 'GET') return res.end(JSON.stringify(pending))
    res.statusCode = 204
    res.end()
  })
  url = await listen(server)
  const unused = createServer()
  closedUrl = await listen(unused)
  await new Promise((done) => unused.close(done))
})
afterEach(async () => {
  await new Promise((done) => server.close(done))
  rmSync(dir, { recursive: true, force: true })
})

// 이 프로세스가 가짜 서버이므로 기다리는 동안 멈추지 않게 비동기로 실행한다.
function worker(over: Record<string, string> = {}): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'worker/src/main.ts'], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH, SUPABASE_URL: url, SUPABASE_SECRET_KEY: KEY, OLLAMA_MODEL: 'm',
      OLLAMA_URL: closedUrl,
      WORKER_TEST_WAIT_MS: '0', WORKER_TEST_LOCK: join(dir, '.lock'), ...over,
    },
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  return new Promise((done, fail) => {
    child.on('error', fail)
    child.on('close', (code) => done({ code, output }))
  })
}

test('대기 기사가 없으면 코드 0. 값의 앞뒤 공백과 주소 끝의 /는 떼고 쓴다', async () => {
  const { code, output } = await worker({ SUPABASE_URL: ` ${url}/ `, SUPABASE_SECRET_KEY: ` ${KEY}\n` })
  expect(output).toContain('완료 0건, 연결 0건, 실패 0건')
  expect(code).toBe(0)
  expect(requests).toEqual([
    { line: 'GET /rest/v1/articles', apikey: KEY },
    { line: 'PATCH /rest/v1/app_status', apikey: KEY },
  ])
  expect(output).not.toContain(KEY)
}, 30_000)

test('Ollama가 꺼져 있으면 이유를 남기고 코드 0. 기사와 실행 신호는 건드리지 않는다', async () => {
  pending = [row]
  const { code, output } = await worker()
  expect(output).toContain('Ollama를 쓸 수 없어 중단')
  expect(output).toContain('Ollama 연결 거부')
  expect(code).toBe(0)
  expect(requests.filter((r) => r.line.startsWith('PATCH'))).toEqual([])
  expect(output).not.toContain(KEY)
}, 30_000)

test.each([401, 500])('DB 오류(HTTP %i)는 코드 1이고 키를 출력하지 않는다', async (status) => {
  failWith = status
  const { code, output } = await worker({ SUPABASE_SECRET_KEY: `${KEY} ` })
  expect(output).toContain(`HTTP ${status}`)
  expect(code).toBe(1)
  expect(output).not.toContain(KEY)
}, 30_000)

test.each([
  ['SUPABASE_SECRET_KEY', 'sb_secret_a b'],
  ['SUPABASE_URL', 'https://a b.example'],
])('%s 안에 공백이 있으면 이름만 알리고 코드 1', async (name, value) => {
  const { code, output } = await worker({ [name]: value })
  expect(code).toBe(1)
  expect(output).toContain(name)
  expect(output).not.toContain(value)
  expect(output).not.toContain(value.split(' ')[0])
  expect(requests).toEqual([])
}, 30_000)

test('공백뿐인 값은 없는 것으로 본다', async () => {
  const { code, output } = await worker({ SUPABASE_SECRET_KEY: '  ' })
  expect(code).toBe(1)
  expect(output).toContain('환경 변수가 없다: SUPABASE_SECRET_KEY')
}, 30_000)
