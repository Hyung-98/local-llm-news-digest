// 모델이나 서버의 문제. 기사 잘못이 아니므로 시도 횟수에 넣지 않는다.
export class LlmUnavailableError extends Error {}

export type Generate = (req: { system: string; user: string; schema: object }) => Promise<unknown>

const TIMEOUT_MS = 5 * 60_000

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
      throw new LlmUnavailableError(`Ollama 연결 실패: ${String(cause)}`, { cause })
    }
    const detail = (await response.text().catch(() => '')).slice(0, 200)
    const message = `Ollama HTTP ${response.status}: ${detail}`
    if (response.status === 404 || response.status >= 500) throw new LlmUnavailableError(message)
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
