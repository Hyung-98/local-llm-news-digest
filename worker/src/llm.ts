// 모델이나 서버의 문제. 기사 잘못이 아니므로 시도 횟수에 넣지 않는다.
export class LlmUnavailableError extends Error {}
// 시간 초과와 5xx는 특정 기사 때문일 수 있어 그 기사의 시도 한 번으로 센다.
export class LlmStalledError extends LlmUnavailableError {}

export type Generate = (req: { system: string; user: string; schema: object }) => Promise<unknown>

const TIMEOUT_MS = 5 * 60_000

// Node fetch에도 300초 제한이 있어 AbortSignal보다 먼저 끊길 수 있다.
function isTimeout(error: unknown): boolean {
  const { name, cause } = error as { name?: string; cause?: { code?: string } }
  return name === 'TimeoutError' || /^UND_ERR_(HEADERS|BODY)_TIMEOUT$/.test(cause?.code ?? '')
}

export function ollama(opts: { url: string; model: string; fetchFn?: typeof fetch }): Generate {
  const { url, model, fetchFn = fetch } = opts
  const endpoint = `${url.replace(/\/+$/, '')}/api/chat`

  async function chat(body: object): Promise<{ message?: { content?: string } }> {
    let response: Response
    try {
      response = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (response.ok) return await response.json()
    } catch (cause) {
      const Failure = isTimeout(cause) ? LlmStalledError : LlmUnavailableError
      throw new Failure(`Ollama 연결 실패: ${String(cause)}`, { cause })
    }
    const detail = (await response.text().catch(() => '')).slice(0, 200)
    const message = `Ollama HTTP ${response.status}: ${detail}`
    if (response.status === 404) {
      throw new LlmUnavailableError(`Ollama에 ${model} 모델이 없다. "ollama pull ${model}"로 설치한다 (${message})`)
    }
    if (response.status >= 500) throw new LlmStalledError(message)
    throw new Error(message)
  }

  return async ({ system, user, schema }) => {
    const data = await chat({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      stream: false,
      // 생각 과정은 시간과 컨텍스트만 쓴다. 생각 기능이 없는 모델은 false를 무시한다.
      think: false,
      format: schema,
      // num_ctx 기본값이 작으면 본문이 조용히 잘린다.
      options: { temperature: 0.2, num_ctx: 8192 },
    })
    return JSON.parse(data.message?.content ?? '')
  }
}
