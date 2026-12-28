import { describe, expect, test, vi } from 'vitest'
import { clipToTokens, estimateTokens, LlmStalledError, LlmUnavailableError, ollama, ollamaProbe } from '../worker/src/llm.ts'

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
      options: { temperature: 0.2, num_ctx: 8192, num_predict: 1000 },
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
    ['400', async () => new Response('bad request', { status: 400 })],
    ['연결 끊김', () => Promise.reject(fetchFailed('ECONNRESET'))],
    ['소켓 닫힘', () => Promise.reject(fetchFailed('UND_ERR_SOCKET'))],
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
    ['JSON이 아니면', '죄송합니다'],
    ['중간에 잘렸으면', '{"titleKo":"새 모델 공개","lines":["공개했'],
  ])('content가 %s 다시 시도할 수 있는 SyntaxError', async (_, content) => {
    await expect(call(reply(content))).rejects.toThrow(SyntaxError)
  })

  test.each(['', ' \n'])('빈 응답은 모델이 멈춘 것으로 본다', async (content) => {
    await expect(call(reply(content))).rejects.toThrow(LlmStalledError)
  })

  test.each([
    ['연결 거부', () => Promise.reject(fetchFailed('ECONNREFUSED')), 'Ollama 연결 거부'],
    ['시간 초과', () => Promise.reject(new DOMException('timed out', 'TimeoutError')), 'Ollama 응답 시간 초과'],
    ['연결 끊김', () => Promise.reject(fetchFailed('ECONNRESET')), 'Ollama 연결 끊김'],
    ['그 밖의 연결 오류', () => Promise.reject(fetchFailed('ENOTFOUND')), 'Ollama 연결 실패: ENOTFOUND'],
    ['500', async () => new Response('boom', { status: 500 }), 'Ollama 오류 응답(HTTP 500): boom'],
  ])('메시지에 원인을 한국어로 적는다: %s', async (_, impl, message) => {
    await expect(call(impl)).rejects.toThrow(message)
  })
})

describe('ollamaProbe', () => {
  const probe = (fetchFn: typeof fetch) => ollamaProbe({ url: 'http://127.0.0.1:11434/', model: 'm', fetchFn })()

  test('기사 요청과 같은 설정으로 아주 짧게 묻고, 답의 내용은 보지 않는다', async () => {
    const fetchFn = reply('{"o')
    await expect(probe(fetchFn)).resolves.toBeUndefined()
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    const body = JSON.parse(init?.body as string)
    // num_ctx가 다르면 Ollama가 모델을 다시 올린다.
    expect(body).toMatchObject({ model: 'm', stream: false, think: false, options: { num_ctx: 8192 } })
    expect(body.format).toBeTypeOf('object')
    expect(body.options.num_predict).toBeLessThanOrEqual(10)
  })

  test.each([400, 404, 500])('HTTP %i이면 LlmUnavailableError', async (status) => {
    await expect(probe(async () => new Response('', { status }))).rejects.toThrow(LlmUnavailableError)
  })
})

describe('토큰 어림', () => {
  test('한글은 글자마다 1, 영문은 3글자에 1', () => {
    expect(estimateTokens('가나다')).toBe(3)
    expect(estimateTokens('abcdef')).toBe(2)
    expect(estimateTokens('가abc')).toBe(2)
  })

  test('정한 만큼만 앞에서 남긴다', () => {
    expect(clipToTokens('가나다라', 2)).toBe('가나')
    expect(clipToTokens('a'.repeat(100), 10)).toBe('a'.repeat(30))
    expect(clipToTokens('짧다', 10)).toBe('짧다')
    expect(clipToTokens('가', -1)).toBe('')
    expect(clipToTokens('가😀', 2)).toBe('가')
  })
})
