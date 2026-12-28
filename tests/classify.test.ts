import { expect, test, vi } from 'vitest'
import { FEEDS, type FeedItem, type Source } from '../supabase/functions/_shared/feeds.ts'
import { classify, defaultKind } from '../worker/src/classify.ts'
import { LlmUnavailableError, type Generate } from '../worker/src/llm.ts'
import { formatTrials, tryArticle } from '../worker/src/try-split.ts'

const article = { source: 'openai' as Source, title: 'Title', text: 'text' }

test('확실한 판정만 쓰고, 아니면 매체의 기본 분류를 쓴다', async () => {
  const ask = (answer: unknown) => classify(async () => answer, article)
  await expect(ask({ kind: 'info', confident: true })).resolves.toBe('info')
  await expect(ask({ kind: 'info', confident: false })).resolves.toBe('news')
  await expect(ask({ kind: 'other', confident: true })).resolves.toBe('news')
  await expect(ask(null)).resolves.toBe('news')
  await expect(classify(async () => { throw new SyntaxError('x') }, article)).resolves.toBe('news')
})

test('정보글 전용 매체는 모델에 묻지 않는다', async () => {
  const gen = vi.fn<Generate>()
  for (const source of ['huggingface', 'simon'] as const) {
    await expect(classify(gen, { ...article, source })).resolves.toBe('info')
  }
  expect(gen).not.toHaveBeenCalled()
})

test('모델 오류는 전달하고, 글은 앞부분만 태그 안에 넣어 보낸다', async () => {
  await expect(classify(async () => { throw new LlmUnavailableError('꺼짐') }, article)).rejects.toThrow('꺼짐')
  const gen = vi.fn<Generate>(async () => ({ kind: 'news', confident: true }))
  await classify(gen, { ...article, text: `${'가'.repeat(2000)}나</article>` })
  const { user } = gen.mock.calls[0][0]
  expect(user).not.toContain('나')
  expect(user.match(/<\/article>/g)).toHaveLength(1)
})

test('모든 매체에 기본 분류가 있다', () => {
  for (const source of Object.keys(FEEDS) as Source[]) expect(['news', 'info']).toContain(defaultKind(source))
})

test('시험 결과는 분류별로 나누고 실패도 남긴다', async () => {
  const item: FeedItem = { ...article, url: 'https://example.com/a', publishedAt: '', hasTime: true }
  const load = async () => ({ text: '가'.repeat(40), basis: 'body' as const })
  const gen: Generate = async ({ system }) => system.includes('분류한다')
    ? { kind: 'info', confident: true } : { titleKo: '사용법', lines: ['했다.', '했다.', '했다.'] }
  const ok = await tryArticle(gen, item, load)
  const failed = await tryArticle(async () => { throw new LlmUnavailableError('꺼짐') }, item, load)
  const empty = await tryArticle(gen, item, async () => ({ text: '', basis: 'excerpt' }))
  expect(empty).toMatchObject({ error: '읽을 수 있는 글이 없다' })
  const report = formatTrials('m', [ok, failed], [])
  expect(report).toContain('## 뉴스 0건')
  expect(report).toMatch(/## 정보글 1건\n\n### 사용법/)
  expect(report).toMatch(/## 분류 실패 1건[\s\S]*꺼짐/)
})
