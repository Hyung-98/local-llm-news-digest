import { describe, expect, test, vi } from 'vitest'
import { LlmUnavailableError, ollama } from '../worker/src/llm.ts'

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
