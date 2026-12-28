import { XMLParser } from 'fast-xml-parser'

export type Source = 'techcrunch' | 'mit' | 'openai'

export const FEEDS: Record<Source, string> = {
  techcrunch: 'https://techcrunch.com/category/artificial-intelligence/feed/',
  mit: 'https://www.technologyreview.com/topic/artificial-intelligence/feed',
  openai: 'https://openai.com/news/rss.xml',
}

export interface FeedItem {
  source: Source
  url: string
  title: string
  text: string
  publishedAt: string // ISO, UTC
  hasTime: boolean
}

const MAX_ITEMS = 100
const MAX_TEXT = 8000

const parser = new XMLParser({
  parseTagValue: false,
  htmlEntities: true,
  isArray: (name) => name === 'item',
})

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
}

// CDATA 안의 개체는 XML 해석기가 풀지 않는다.
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] !== '#') return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : match
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : match
  })
}

// 태그를 먼저 지워야 개체로 적힌 '<'가 본문 글자로 남는다.
function plainText(html: unknown): string {
  if (typeof html !== 'string') return ''
  const stripped = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim()
}

export function canonicalUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_') || key === 'fbclid' || key === 'gclid' || key === 'ref') url.searchParams.delete(key)
  }
  url.hash = ''
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url.href
}

// Postgres는 짝 잃은 문자(slice가 이모지를 반으로 갈라도 생긴다)와 NUL을 거부한다.
export function clip(text: string, max: number): string {
  return text.slice(0, max).replace(/[\p{Cs}\0]/gu, '')
}

// Edge Function CPU 한도(2초) 때문에 해석하기 전에 잘라낸다.
function truncateFeed(xml: string): string {
  const closing = '</item>'
  let end = 0
  for (let count = 0; count < MAX_ITEMS; count++) {
    const found = xml.indexOf(closing, end)
    if (found === -1) return xml
    end = found + closing.length
  }
  return `${xml.slice(0, end)}</channel></rss>`
}

function readChannel(xml: string): { item?: Record<string, unknown>[] } {
  let channel: unknown
  try {
    channel = parser.parse(truncateFeed(xml))?.rss?.channel
  } catch (cause) {
    throw new Error('not an RSS feed', { cause })
  }
  if (channel === undefined) throw new Error('not an RSS feed')
  return channel as { item?: Record<string, unknown>[] }
}

export function parseFeed(source: Source, xml: string): FeedItem[] {
  return (readChannel(xml).item ?? []).flatMap((item) => {
    const title = clip(plainText(item.title), MAX_TEXT).trim()
    const url = typeof item.link === 'string' ? canonicalUrl(decodeEntities(item.link)) : null
    const published = new Date(typeof item.pubDate === 'string' ? item.pubDate : NaN)
    if (!title || !url || Number.isNaN(published.getTime())) return []
    const publishedAt = published.toISOString()
    return [{
      source,
      url,
      title,
      text: clip(plainText(item['content:encoded']) || plainText(item.description), MAX_TEXT),
      publishedAt,
      // OpenAI는 날짜만 아는 글에 00:00 UTC를 찍는다.
      hasTime: !(source === 'openai' && publishedAt.endsWith('T00:00:00.000Z')),
    }]
  })
}
