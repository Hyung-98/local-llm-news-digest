import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { clip } from '../../supabase/functions/_shared/feeds.ts'

export type Basis = 'body' | 'excerpt'

const MAX_HTML = 5_000_000
const MAX_TEXT = 8000
const MIN_BODY = 500
// 유료 표시가 있어도 전문을 보내는 매체가 있다. 이보다 짧을 때만 앞부분만 공개한 것으로 본다.
const MIN_LOCKED_BODY = 2000
const LOCKED = /"isAccessibleForFree"\s*:\s*"?false/i
const TIMEOUT_MS = 20_000

// 글자만 쓰므로 상대 주소를 풀 기준(url)은 필요 없다.
export function extractBody(html: string, _url: string): string {
  const { document } = parseHTML(html)
  const content = new Readability(document).parse()?.textContent ?? ''
  return content.replace(/\s+/g, ' ').trim()
}

async function fetchHtml(url: string, fetchFn: typeof fetch): Promise<string | null> {
  const response = await fetchFn(url, {
    headers: { 'User-Agent': 'ai-news-reader/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const type = response.headers.get('content-type') ?? ''
  if (!response.ok || !/text\/html|application\/xhtml\+xml/i.test(type)) return null
  return response.text()
}

// 본문을 못 읽어도 요약은 해야 하므로 던지지 않고 피드 글을 쓴다.
export async function loadText(
  url: string,
  feedText: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ text: string; basis: Basis }> {
  try {
    const html = await fetchHtml(url, fetchFn)
    if (html !== null && html.length <= MAX_HTML) {
      const body = extractBody(html, url)
      if (LOCKED.test(html) && body.length < MIN_LOCKED_BODY) {
        return { text: clip(feedText.trim() ? feedText : body, MAX_TEXT), basis: 'excerpt' }
      }
      if (body.length >= MIN_BODY) return { text: clip(body, MAX_TEXT), basis: 'body' }
    }
  } catch {
    // 연결 실패, 시간 초과, 추출기 오류
  }
  return { text: clip(feedText, MAX_TEXT), basis: 'excerpt' }
}
