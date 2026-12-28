import { clip } from '../../supabase/functions/_shared/feeds.ts'

// 모델을 쓸 수 없다. 연결 거부와 404(모델 없음)는 기사와 상관없으므로 시도 횟수에 넣지 않는다.
export class LlmUnavailableError extends Error {}
// 시간 초과, 5xx, 연결 끊김, 404가 아닌 4xx, 빈 응답. 기사 탓인지 모델 탓인지 모르므로 articleProbe로 가린다.
export class LlmStalledError extends LlmUnavailableError {}

export type Generate = (req: { system: string; user: string; schema: object }) => Promise<unknown>

const TIMEOUT_MS = 5 * 60_000
// 모델을 다시 올리는 시간까지 기다린다.
const PROBE_TIMEOUT_MS = 2 * 60_000

// num_ctx 기본값이 작으면 본문이 조용히 잘린다.
const NUM_CTX = 8192
const NUM_PREDICT = 1000
// 프롬프트와 출력이 함께 num_ctx를 쓴다. 200은 모델이 덧붙이는 대화 형식의 자리다.
export const PROMPT_TOKENS = NUM_CTX - NUM_PREDICT - 200

// 실제 토큰 수는 모델마다 달라서 영문은 3글자, 한글과 그 밖의 문자는 1글자를 1토큰으로 넉넉히 잡는다.
const thirds = (char: string) => (char <= '\x7f' ? 1 : 3)

export function estimateTokens(text: string): number {
  let sum = 0
  for (let i = 0; i < text.length; i++) sum += thirds(text[i])
  return sum / 3
}

export function clipToTokens(text: string, max: number): string {
  let room = max * 3
  let end = 0
  while (end < text.length && (room -= thirds(text[end])) >= 0) end++
  return clip(text, end)
}

// Node fetch에도 300초 제한이 있어 AbortSignal보다 먼저 끊길 수 있다.
export function connectionProblem(error: unknown): { refused: boolean; message: string } {
  const { name, cause } = error as { name?: string; cause?: { code?: string; message?: string } }
  const code = cause?.code ?? ''
  if (code === 'ECONNREFUSED') return { refused: true, message: 'Ollama 연결 거부. Ollama가 켜져 있는지 확인한다' }
  if (name === 'TimeoutError' || /^UND_ERR_(HEADERS|BODY|CONNECT)_TIMEOUT$|^ETIMEDOUT$/.test(code)) {
    return { refused: false, message: 'Ollama 응답 시간 초과' }
  }
  if (/^(ECONNRESET|EPIPE|UND_ERR_SOCKET)$/.test(code)) return { refused: false, message: `Ollama 연결 끊김(${code})` }
  if (error instanceof SyntaxError) return { refused: false, message: 'Ollama 응답이 JSON이 아니다' }
  return { refused: false, message: `Ollama 연결 실패: ${code || cause?.message || String(error)}` }
}

export interface OllamaOptions { url: string; model: string; fetchFn?: typeof fetch }

interface ChatRequest {
  messages: { role: string; content: string }[]
  schema: object
  numPredict: number
  timeoutMs: number
}

async function chat(opts: OllamaOptions, req: ChatRequest): Promise<string> {
  const { url, model, fetchFn = fetch } = opts
  let response: Response
  try {
    response = await fetchFn(`${url.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: req.messages,
        stream: false,
        // 생각 과정은 시간과 컨텍스트만 쓴다. 생각 기능이 없는 모델은 false를 무시한다.
        think: false,
        format: req.schema,
        options: { temperature: 0.2, num_ctx: NUM_CTX, num_predict: req.numPredict },
      }),
      signal: AbortSignal.timeout(req.timeoutMs),
    })
    if (response.ok) {
      const data = await response.json() as { message?: { content?: string } }
      return data.message?.content ?? ''
    }
  } catch (cause) {
    const { refused, message } = connectionProblem(cause)
    throw new (refused ? LlmUnavailableError : LlmStalledError)(message, { cause })
  }
  const detail = (await response.text().catch(() => '')).slice(0, 200)
  const message = `Ollama 오류 응답(HTTP ${response.status}): ${detail}`
  if (response.status === 404) {
    throw new LlmUnavailableError(`Ollama에 ${model} 모델이 없다. "ollama pull ${model}"로 설치한다. ${message}`)
  }
  throw new LlmStalledError(message)
}

export function ollama(opts: OllamaOptions): Generate {
  return async ({ system, user, schema }) => {
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }]
    const content = await chat(opts, { messages, schema, numPredict: NUM_PREDICT, timeoutMs: TIMEOUT_MS })
    if (!content.trim()) throw new LlmStalledError('Ollama가 빈 응답을 보냈다')
    // num_predict에서 잘린 응답은 여기서 SyntaxError가 되어 다시 시도된다.
    return JSON.parse(content)
  }
}

const PROBE_SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }

// 기사와 무관한 짧은 요청도 실패하는지 본다. 실패하면 LlmUnavailableError를 던진다.
export function ollamaProbe(opts: OllamaOptions): () => Promise<void> {
  return async () => {
    await chat(opts, {
      messages: [{ role: 'user', content: 'ok' }], schema: PROBE_SCHEMA, numPredict: 5, timeoutMs: PROBE_TIMEOUT_MS,
    })
  }
}
