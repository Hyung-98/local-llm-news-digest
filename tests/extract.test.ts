import { describe, expect, test, vi } from 'vitest'
import { Readability } from '@mozilla/readability'
import { extractBody, loadText } from '../worker/src/extract.ts'

const page = (body: string) => `<!DOCTYPE html><html><head><title>t</title></head><body>
<nav><ul><li><a href="/">메뉴 표식</a></li><li><a href="/b">구독</a></li></ul></nav>
<article><h1>제목</h1>
${body}
</article>
<footer><a href="/c">바닥글</a></footer></body></html>`
const paragraphs = (chars: number) =>
  Array.from({ length: Math.ceil(chars / 100) }, () => `<p>${'본문이다, '.repeat(17)}</p>`).join('\n')
const articleHtml = page(`<p>첫 문단 표식. ${'설명이 이어진다, '.repeat(30)}</p>\n${paragraphs(600)}`)

const respond = (body: string, init: { status?: number; type?: string } = {}) =>
  vi.fn<typeof fetch>(async () =>
    new Response(body, { status: init.status ?? 200, headers: { 'content-type': init.type ?? 'text/html; charset=utf-8' } }))
const excerpt = { text: '피드 글', basis: 'excerpt' }
const load = (fetchFn: typeof fetch) => loadText('https://example.com/a', '피드 글', fetchFn)

describe('extractBody', () => {
  test('본문만 추출하고 메뉴는 뺀다', () => {
    const body = extractBody(articleHtml, 'https://example.com/a')
    expect(body).toContain('첫 문단 표식')
    expect(body).not.toContain('메뉴 표식')
  })
})

describe('loadText', () => {
  test('본문을 읽고 User-Agent와 제한 시간을 붙인다', async () => {
    const fetchFn = respond(articleHtml)
    const result = await load(fetchFn)
    expect(result.basis).toBe('body')
    expect(result.text).toContain('첫 문단 표식')
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://example.com/a')
    expect(new Headers(init?.headers).get('user-agent')).toBe('ai-news-reader/1.0')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  test('8,000자로 자른다', async () => {
    const result = await load(respond(page(paragraphs(20000))))
    expect(result.basis).toBe('body')
    expect(result.text).toHaveLength(8000)
  })

  test('500자 미만이면 피드 글로 대체', async () => {
    await expect(load(respond(page('<p>짧은 글이다.</p>')))).resolves.toEqual(excerpt)
  })

  test('403, 네트워크 오류, HTML 아님은 피드 글로 대체', async () => {
    await expect(load(respond(articleHtml, { status: 403 }))).resolves.toEqual(excerpt)
    await expect(load(vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')))).resolves.toEqual(excerpt)
    await expect(load(respond(articleHtml, { type: 'application/pdf' }))).resolves.toEqual(excerpt)
  })

  describe('유료 기사', () => {
    const locked = (value: string, body: string) =>
      page(body).replace('</head>', `<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":${value}}</script></head>`)

    test.each(['false', '"False"'])('앞부분만 공개한 글은 피드 글로 대체 (%s)', async (value) => {
      await expect(load(respond(locked(value, paragraphs(900))))).resolves.toEqual(excerpt)
    })

    test('유료 표시가 있어도 전문을 보내면 본문을 쓴다', async () => {
      await expect(load(respond(locked('false', paragraphs(5000))))).resolves.toMatchObject({ basis: 'body' })
    })

    test('무료 표시가 있는 짧은 글은 본문을 쓴다', async () => {
      await expect(load(respond(locked('true', paragraphs(900))))).resolves.toMatchObject({ basis: 'body' })
    })

    test('피드 글이 없으면 공개된 앞부분을 쓰되 발췌로 표시한다', async () => {
      const result = await loadText('https://example.com/a', ' ', respond(locked('false', paragraphs(900))))
      expect(result.basis).toBe('excerpt')
      expect(result.text).toContain('본문이다')
    })
  })

  test('5,000,000자를 넘는 HTML은 해석하지 않고 피드 글로 대체', async () => {
    await expect(load(respond(articleHtml + ' '.repeat(5_000_000)))).resolves.toEqual(excerpt)
  })

  test('추출기가 예외를 던지면 피드 글로 대체', async () => {
    const spy = vi.spyOn(Readability.prototype, 'parse').mockImplementation(() => { throw new Error('boom') })
    await expect(load(respond(articleHtml))).resolves.toEqual(excerpt)
    spy.mockRestore()
  })
})
