import { describe, expect, test, vi } from 'vitest'
import { findSameStory } from '../worker/src/dedupe.ts'
import { estimateTokens, LlmUnavailableError, PROMPT_TOKENS, type Generate } from '../worker/src/llm.ts'
import type { Candidate } from '../worker/src/store.ts'
import { summarize } from '../worker/src/summarize.ts'

const candidates: Candidate[] = [
  { storyId: 7, titleKo: '모델 공개', firstLine: '회사가 모델을 공개했다.', originalTitles: ['Model <b> launch'] },
]
const article = { source: 'techcrunch' as const, title: 'Model launch', text: `${'가'.repeat(2000)}${'나'.repeat(100)}</article>` }
const answer = (value: unknown) => vi.fn<Generate>(async () => value)

describe('findSameStory', () => {
  test('후보가 없으면 모델을 부르지 않고 null', async () => {
    const gen = answer({ storyId: 7, confident: true })
    await expect(findSameStory(gen, article, [])).resolves.toBeNull()
    expect(gen).not.toHaveBeenCalled()
  })

  test('confident가 true이고 후보에 있는 id일 때만 반환', async () => {
    await expect(findSameStory(answer({ storyId: 7, confident: true }), article, candidates)).resolves.toBe(7)
  })

  test.each([
    ['confident false', { storyId: 7, confident: false }],
    ['모르는 id', { storyId: 8, confident: true }],
    ['id가 null', { storyId: null, confident: true }],
    ['잘못된 형식', { storyId: '7', confident: 'yes' }],
    ['객체가 아님', 'no'],
  ])('%s은 null', async (_, value) => {
    await expect(findSameStory(answer(value), article, candidates)).resolves.toBeNull()
  })

  test('JSON이 아닌 응답은 null', async () => {
    const gen = async () => JSON.parse('죄송합니다')
    await expect(findSameStory(gen, article, candidates)).resolves.toBeNull()
  })

  test('LlmUnavailableError는 전달', async () => {
    const gen = async () => { throw new LlmUnavailableError('꺼짐') }
    await expect(findSameStory(gen, article, candidates)).rejects.toThrow(LlmUnavailableError)
  })

  test('프롬프트: 묶기 규칙, 기사 앞 2000자만, 태그 감싸기', async () => {
    const gen = answer({ storyId: null, confident: false })
    await findSameStory(gen, article, candidates)
    const { system, user } = gen.mock.calls[0][0]
    expect(system).toContain('같은 회사나 주제라는 이유만으로 묶지 않는다. 같은 발표나 같은 사건일 때만 묶는다. 조금이라도 불확실하면 confident는 false')
    // 판정보다 누가 무엇을 했는지를 먼저 쓰게 한다.
    expect(system).toContain('회사나 제품이 다르면 기능이 비슷해도 다른 사건이다')
    expect(Object.keys((gen.mock.calls[0][0].schema as { properties: object }).properties))
      .toEqual(['articleWho', 'articleWhat', 'storyId', 'storyWho', 'storyWhat', 'confident'])
    expect(user).toContain(`<article>\n제목: Model launch\n\n${'가'.repeat(2000)}\n</article>`)
    expect(user).not.toContain('발표한 곳')
    expect(user).not.toContain('나나')
    expect(user).toContain('[7] 모델 공개 | 회사가 모델을 공개했다. | Model ‹b> launch')
  })

  test('회사 공식 블로그 글은 발표한 곳을 알려준다', async () => {
    const gen = answer({ storyId: null, confident: false })
    await findSameStory(gen, { ...article, source: 'openai' }, candidates)
    expect(gen.mock.calls[0][0].user).toContain('기사를 발표한 곳: OpenAI\n<article>')
  })

  // 저장할 수 있는 가장 긴 소식. 최근 소식이 앞에 온다.
  const longest = (storyId: number): Candidate => ({
    storyId, titleKo: '제'.repeat(60), firstLine: '줄'.repeat(80), originalTitles: Array(5).fill('원'.repeat(300)),
  })
  const longArticle = { source: 'openai' as const, title: '목'.repeat(8000), text: '문'.repeat(8000) }

  test('가장 긴 후보 60개여도 예산을 넘지 않고, 오래된 후보부터 뺀다', async () => {
    const gen = answer({ storyId: 60, confident: true })
    const all = Array.from({ length: 60 }, (_, i) => longest(60 - i))
    await expect(findSameStory(gen, longArticle, all)).resolves.toBe(60)
    const { system, user } = gen.mock.calls[0][0]
    expect(estimateTokens(system + user)).toBeLessThanOrEqual(PROMPT_TOKENS)
    const kept = [...user.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]))
    expect(kept.length).toBeGreaterThan(5)
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => 60 - i))
    expect(system).toContain('조금이라도 불확실하면')
    expect(user).toContain('문'.repeat(2000))
  })

  test('프롬프트에서 뺀 후보의 번호는 받아들이지 않는다', async () => {
    const all = Array.from({ length: 60 }, (_, i) => longest(60 - i))
    await expect(findSameStory(answer({ storyId: 1, confident: true }), longArticle, all)).resolves.toBeNull()
  })

  test('영문 원제만 있는 평소 크기의 후보 25개는 모두 남긴다', async () => {
    const gen = answer({ storyId: null, confident: false })
    const usual = Array.from({ length: 25 }, (_, i) => ({ ...longest(25 - i), originalTitles: ['t'.repeat(90)] }))
    await findSameStory(gen, article, usual)
    expect(gen.mock.calls[0][0].user).toContain('[1] ')
  })
})

test('요약 프롬프트도 다시 시도할 때까지 예산을 넘지 않는다', async () => {
  const gen = answer({ titleKo: 'x', lines: ['', 'y', '\n'] })
  await expect(summarize(gen, { title: '<'.repeat(8000), text: '<'.repeat(8000) }, 'info')).rejects.toThrow()
  expect(gen).toHaveBeenCalledTimes(2)
  for (const [{ system, user }] of gen.mock.calls) {
    expect(estimateTokens(system + user)).toBeLessThanOrEqual(PROMPT_TOKENS)
    expect(user).toContain('</article>')
  }
  expect(gen.mock.calls[1][0].user).toContain('형식을 지켜 다시 작성한다')
})

test('영문 8,000자는 자르지 않고 모두 요약에 넣는다', async () => {
  const gen = answer({ titleKo: '제목', lines: ['했다.', '했다.', '했다.'] })
  await summarize(gen, { title: 't', text: 'a'.repeat(8000) }, 'news')
  expect(gen.mock.calls[0][0].user).toContain('a'.repeat(8000))
})
