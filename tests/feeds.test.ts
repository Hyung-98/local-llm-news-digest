import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { canonicalUrl, clip, parseFeed } from '../supabase/functions/_shared/feeds.ts'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.xml`, import.meta.url), 'utf8')
const techcrunchXml = fixture('techcrunch')
const mitXml = fixture('mit')
const openaiXml = fixture('openai')

const rss = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items}</channel></rss>`
const itemXml = ({ title = '제목', link = 'https://example.com/a', pubDate = 'Sun, 27 Dec 2026 10:00:00 GMT', description = '글' } = {}) =>
  `<item><title>${title}</title><link>${link}</link><pubDate>${pubDate}</pubDate><description>${description}</description></item>`
const feedWithItems = (n: number) =>
  rss(Array.from({ length: n }, (_, i) => itemXml({ link: `https://example.com/${i}` })).join(''))

describe('canonicalUrl', () => {
  test('추적 매개변수, 해시, 끝 슬래시를 정리한다', () => {
    expect(canonicalUrl('https://TechCrunch.com/a/?utm_source=rss&id=3#x')).toBe('https://techcrunch.com/a?id=3')
    expect(canonicalUrl('https://techcrunch.com/a')).toBe(canonicalUrl('https://techcrunch.com/a/'))
    expect(canonicalUrl('https://example.com/a?fbclid=1&gclid=2&ref=3&utm_campaign=4')).toBe('https://example.com/a')
  })

  test('http(s)가 아닌 주소는 null', () => {
    expect(canonicalUrl('javascript:alert(1)')).toBeNull()
    expect(canonicalUrl('not a url')).toBeNull()
  })
})

describe('parseFeed', () => {
  test('항목의 출처, 주소, 발행 시각을 읽는다', () => {
    const [item] = parseFeed('techcrunch', techcrunchXml)
    expect(item).toMatchObject({
      source: 'techcrunch',
      url: 'https://techcrunch.com/2026/12/27/invented-robot-barista',
      publishedAt: '2026-12-27T15:30:00.000Z',
      hasTime: true,
    })
  })

  test('HTML 개체를 풀고 태그를 제거한다', () => {
    const [item] = parseFeed('techcrunch', techcrunchXml)
    expect(item.title).toContain('‘')
    expect(item.text).toContain('like & adjust')
    expect(item.text).not.toMatch(/<[a-z]/i)
  })

  test('XML로 이스케이프된 HTML도 태그를 제거하고, 부등호는 남긴다', () => {
    const [item] = parseFeed('mit', rss(itemXml({ description: '&lt;p&gt;3 &amp;lt; 5&amp;nbsp;이다&lt;/p&gt;' })))
    expect(item.text).toBe('3 < 5 이다')
  })

  test('모르는 개체 이름은 그대로 둔다', () => {
    const [item] = parseFeed('mit', rss(itemXml({ description: '<![CDATA[&constructor; &toString;]]>' })))
    expect(item.text).toBe('&constructor; &toString;')
  })

  test('전문이 있으면 발췌 대신 전문을 쓰고 8,000자로 자른다', () => {
    const [item] = parseFeed('mit', mitXml)
    expect(item.text).toContain('Paragraph 1 of an invented story')
    expect(item.text).not.toContain('teaser')
    expect(item.text.length).toBeGreaterThan(500)
    expect(item.text.length).toBeLessThanOrEqual(8000)
  })

  test('OpenAI의 00:00 UTC는 시각 없음으로 본다', () => {
    expect(parseFeed('openai', openaiXml).map(i => i.hasTime)).toEqual([false, true])
  })

  test('앞의 100개 항목만 해석한다', () => {
    const items = parseFeed('openai', feedWithItems(1500))
    expect(items).toHaveLength(100)
    expect(items.at(-1)?.url).toBe('https://example.com/99')
  })

  test('RSS가 아닌 응답은 오류', () => {
    expect(() => parseFeed('mit', '<html><body>Blocked</body></html>')).toThrow('not an RSS feed')
    expect(() => parseFeed('mit', '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><p>Error<br></body></html>')).toThrow('not an RSS feed')
    expect(() => parseFeed('mit', '')).toThrow('not an RSS feed')
  })

  test('항목이 없는 RSS는 빈 목록', () => {
    expect(parseFeed('mit', rss(''))).toEqual([])
    expect(parseFeed('mit', '<rss version="2.0"><channel></channel></rss>')).toEqual([])
  })

  test('제목, 주소, 날짜가 잘못된 항목만 건너뛴다', () => {
    const feed = rss(
      itemXml({ title: '' }) +
        itemXml({ link: 'javascript:alert(1)' }) +
        itemXml({ pubDate: 'someday' }) +
        itemXml({ title: '정상', link: 'https://example.com/ok' }),
    )
    expect(parseFeed('mit', feed).map(i => i.title)).toEqual(['정상'])
  })

  test('Atom 피드는 link의 href와 published를 읽고, 추적용 해시를 뗀다', () => {
    const entry = (n: number) => `<entry><title type="html">A &amp;amp; B ${n}</title>
      <link rel="replies" href="https://example.com/no"/><link href="https://example.com/${n}/#atom-tag" rel="alternate"/>
      <published>2026-12-27T11:54:04+00:00</published><updated>2026-12-28T00:00:00+00:00</updated>
      <summary type="html">&lt;p&gt;글이다&lt;/p&gt;</summary></entry>`
    const atom = (body: string) =>
      `<?xml version="1.0" encoding="utf-8"?>\n<feed xml:lang="en-us" xmlns="http://www.w3.org/2005/Atom"><title>t</title>${body}</feed>`
    expect(parseFeed('simon', atom(entry(1)))).toEqual([{
      source: 'simon', url: 'https://example.com/1', title: 'A & B 1', text: '글이다',
      publishedAt: '2026-12-27T11:54:04.000Z', hasTime: true,
    }])
    expect(parseFeed('simon', atom(Array.from({ length: 150 }, (_, i) => entry(i)).join('')))).toHaveLength(100)
    expect(parseFeed('simon', atom(''))).toEqual([])
  })

  test('날짜만 찍는 매체의 정해진 시각은 시각 없음으로 본다', () => {
    const at = (time: string) => rss(itemXml({ pubDate: `Tue, 22 Dec 2026 ${time} GMT` }))
    expect(parseFeed('mistral', at('12:00:42'))[0].hasTime).toBe(false)
    expect(parseFeed('huggingface', at('00:00:00'))[0].hasTime).toBe(false)
    expect(parseFeed('decoder', at('12:00:00'))[0].hasTime).toBe(true)
  })
})

describe('clip', () => {
  test('짝을 이룬 문자를 반으로 자르지 않는다', () => {
    expect(clip('abc', 8)).toBe('abc')
    expect(clip('abcd', 2)).toBe('ab')
    expect(clip('a😀b', 2)).toBe('a')
    expect(clip('a😀b', 3)).toBe('a😀')
    expect(clip('a\udc00b', 8)).toBe('ab')
  })

  test('피드 글을 자를 때도 적용한다', () => {
    const [item] = parseFeed('mit', rss(itemXml({ description: `${'a'.repeat(7999)}😀` })))
    expect(item.text).toBe('a'.repeat(7999))
  })
})

describe('DB에 넣을 수 없는 문자', () => {
  test('clip은 NUL 문자를 지운다', () => {
    expect(clip('a\0b', 8)).toBe('ab')
  })

  test('제목과 글에서 NUL과 짝 잃은 문자를 지운다', () => {
    const [item] = parseFeed('mit', rss(itemXml({
      title: '<![CDATA[제&#0;목&#xD800; 😀]]>',
      description: '<![CDATA[본&#xDC00;문\0&#x0;]]>',
    })))
    expect(item.title).toBe('제목 😀')
    expect(item.text).toBe('본문')
  })

  test('지우고 남는 글자가 없는 제목의 항목은 건너뛴다', () => {
    expect(parseFeed('mit', rss(itemXml({ title: '<![CDATA[&#0;&#xD800;]]>' })))).toEqual([])
  })
})
