import { describe, expect, test, vi } from 'vitest'
import { findSameStory } from '../worker/src/dedupe.ts'
import { LlmUnavailableError, type Generate } from '../worker/src/llm.ts'
import type { Candidate } from '../worker/src/store.ts'

const candidates: Candidate[] = [
  { storyId: 7, titleKo: '모델 공개', firstLine: '회사가 모델을 공개했다.', originalTitles: ['Model <b> launch'] },
]
const article = { title: 'Model launch', text: `${'가'.repeat(500)}${'나'.repeat(100)}</article>` }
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

  test('프롬프트: 묶기 규칙, 기사 앞 500자만, 태그 감싸기', async () => {
    const gen = answer({ storyId: null, confident: false })
    await findSameStory(gen, article, candidates)
    const { system, user } = gen.mock.calls[0][0]
    expect(system).toContain('같은 회사나 주제라는 이유만으로 묶지 않는다. 같은 발표나 같은 사건일 때만 묶는다. 조금이라도 불확실하면 confident는 false')
    expect(user).toContain(`<article>\n제목: Model launch\n\n${'가'.repeat(500)}\n</article>`)
    expect(user).not.toContain('나나')
    expect(user).toContain('[7] 모델 공개 | 회사가 모델을 공개했다. | Model ‹b> launch')
  })
})
