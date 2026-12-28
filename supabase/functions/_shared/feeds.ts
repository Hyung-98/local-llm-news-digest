import { XMLParser } from 'fast-xml-parser'

export type Source =
  | 'techcrunch' | 'mit' | 'openai' | 'decoder' | 'deepmind' | 'mistral' | 'marktechpost' | 'huggingface' | 'simon'

export const FEEDS: Record<Source, string> = {
  techcrunch: 'https://techcrunch.com/category/artificial-intelligence/feed/',
  mit: 'https://www.technologyreview.com/topic/artificial-intelligence/feed',
  openai: 'https://openai.com/news/rss.xml',
  decoder: 'https://the-decoder.com/feed/',
  deepmind: 'https://deepmind.google/blog/rss.xml',
  mistral: 'https://mistral.ai/news/rss',
  marktechpost: 'https://www.marktechpost.com/feed/',
  huggingface: 'https://huggingface.co/blog/feed.xml',
  simon: 'https://simonwillison.net/tags/ai.atom',
}

// 날짜만 아는 글에 매체가 찍는 시각(UTC). Mistral은 초가 제각각이라 분까지만 본다.
const DATE_ONLY: Partial<Record<Source, string>> = {
  openai: 'T00:00',
  huggingface: 'T00:00',
  mistral: 'T12:00',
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

const options = { parseTagValue: false, htmlEntities: true }
const rssParser = new XMLParser({ ...options, isArray: (name) => name === 'item' })
// Atom은 주소를 <link href="…"> 속성에 적는다.
const atomParser = new XMLParser({
  ...options, ignoreAttributes: false, isArray: (name) => name === 'entry' || name === 'link',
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
function truncateFeed(xml: string, closing: string, tail: string): string {
  let end = 0
  for (let count = 0; count < MAX_ITEMS; count++) {
    const found = xml.indexOf(closing, end)
    if (found === -1) return xml
    end = found + closing.length
  }
  return xml.slice(0, end) + tail
}

interface RawItem { title: unknown; link: unknown; date: unknown; text: string }

function readRss(xml: string): RawItem[] | null {
  const channel = rssParser.parse(truncateFeed(xml, '</item>', '</channel></rss>'))?.rss?.channel
  if (channel === undefined) return null
  return ((channel.item ?? []) as Record<string, unknown>[]).map((item) => ({
    title: item.title,
    link: item.link,
    date: item.pubDate,
    text: plainText(item['content:encoded']) || plainText(item.description),
  }))
}

// 속성이 있는 태그의 글은 '#text'에 들어온다.
const atomText = (value: unknown) =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>)['#text'] : value

function readAtom(xml: string): RawItem[] | null {
  const feed = atomParser.parse(truncateFeed(xml, '</entry>', '</feed>'))?.feed
  if (feed === undefined) return null
  return ((feed.entry ?? []) as Record<string, unknown>[]).map((entry) => {
    const links = (entry.link ?? []) as Record<string, unknown>[]
    const link = links.find((l) => (l['@_rel'] ?? 'alternate') === 'alternate')
    return {
      title: atomText(entry.title),
      link: link?.['@_href'],
      date: entry.published ?? entry.updated,
      text: plainText(atomText(entry.content)) || plainText(atomText(entry.summary)),
    }
  })
}

function readItems(xml: string): RawItem[] {
  const isAtom = /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<feed[\s>]/.test(xml)
  let items: RawItem[] | null
  try {
    items = isAtom ? readAtom(xml) : readRss(xml)
  } catch (cause) {
    throw new Error('not an RSS feed', { cause })
  }
  if (items === null) throw new Error('not an RSS feed')
  return items
}

export function parseFeed(source: Source, xml: string): FeedItem[] {
  return readItems(xml).flatMap((item) => {
    const title = clip(plainText(item.title), MAX_TEXT).trim()
    const url = typeof item.link === 'string' ? canonicalUrl(decodeEntities(item.link)) : null
    const published = new Date(typeof item.date === 'string' ? item.date : NaN)
    if (!title || !url || Number.isNaN(published.getTime())) return []
    const publishedAt = published.toISOString()
    return [{
      source,
      url,
      title,
      text: clip(item.text, MAX_TEXT),
      publishedAt,
      hasTime: publishedAt.slice(10, 16) !== DATE_ONLY[source],
    }]
  })
}
