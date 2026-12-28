import { describe, expect, test, vi } from 'vitest'
import { LlmStalledError, LlmUnavailableError, ollama } from '../worker/src/llm.ts'

const req = { system: '시스템', user: '사용자', schema: { type: 'object' } }
const reply = (content: string) => vi.fn<typeof fetch>(async () => Response.json({ message: { content } }))
const call = (fetchFn: typeof fetch) => ollama({ url: 'http://127.0.0.1:11434', model: 'm', fetchFn })(req)

describe('ollama', () => {
  test('요청 형식', async () => {
    const fetchFn = reply('{"a":1}')
    await expect(call(fetchFn)).resolves.toEqual({ a: 1 })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    expect(init?.method).toBe('POST')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(init?.body as string)).toEqual({
      model: 'm',
      messages: [{ role: 'system', content: '시스템' }, { role: 'user', content: '사용자' }],
      stream: false,
      think: false,
      format: { type: 'object' },
      options: { temperature: 0.2, num_ctx: 8192 },
    })
  })

  test.each([
    ['연결 거부', () => Promise.reject(new TypeError('fetch failed'))],
    ['시간 초과', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['404', async () => Response.json({ error: "model 'm' not found" }, { status: 404 })],
    ['500', async () => new Response('boom', { status: 500 })],
    ['Ollama가 아닌 응답', async () => new Response('<html>')],
  ])('%s은 LlmUnavailableError', async (_, impl) => {
    await expect(call(impl)).rejects.toThrow(LlmUnavailableError)
  })

  const fetchFailed = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })

  test.each([
    ['시간 초과', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['응답 헤더 시간 초과', () => Promise.reject(fetchFailed('UND_ERR_HEADERS_TIMEOUT'))],
    ['응답 본문 시간 초과', () => Promise.reject(fetchFailed('UND_ERR_BODY_TIMEOUT'))],
    ['500', async () => new Response('boom', { status: 500 })],
    ['503', async () => new Response('busy', { status: 503 })],
  ])('%s은 기사 탓일 수 있는 LlmStalledError', async (_, impl) => {
    await expect(call(impl)).rejects.toThrow(LlmStalledError)
  })

  test.each([
    ['연결 거부', () => Promise.reject(fetchFailed('ECONNREFUSED'))],
    ['404', async () => Response.json({ error: 'not found' }, { status: 404 })],
  ])('%s은 LlmStalledError가 아니다', async (_, impl) => {
    const error = await call(impl).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LlmUnavailableError)
    expect(error).not.toBeInstanceOf(LlmStalledError)
  })

  test('404 메시지에 없는 모델 이름을 담는다', async () => {
    const fetchFn = async () => new Response('', { status: 404 })
    await expect(ollama({ url: 'http://x', model: 'qwen:7b', fetchFn })(req)).rejects.toThrow('qwen:7b 모델이 없다')
  })

  test('오류 메시지에 Ollama의 설명을 담는다', async () => {
    const fetchFn = async () => Response.json({ error: "model 'm' not found" }, { status: 404 })
    await expect(call(fetchFn)).rejects.toThrow("model 'm' not found")
  })

  test.each([
    ['content가 JSON이 아니면', reply('죄송합니다')],
    ['400이면', async () => new Response('bad request', { status: 400 })],
  ])('%s LlmUnavailableError가 아닌 오류', async (_, fetchFn) => {
    const error = await call(fetchFn).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(LlmUnavailableError)
  })
})
