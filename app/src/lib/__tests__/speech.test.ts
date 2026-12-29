import type { Story } from '@/lib/news'
import { createSpeaker, speechText, type Speaking } from '@/lib/speech'

const story = (id: number, over: Partial<Story> = {}): Story => ({
  id, kind: 'news', titleKo: `제목 ${id}`, lines: ['하나.', '둘.', '셋.'], basis: 'body', collectedOn: '2026-12-28', links: [], ...over,
})

function setup() {
  const queue: SpeechSynthesisUtterance[] = []
  const synth = {
    speaking: false, pending: false, paused: false,
    speak: jest.fn((u: SpeechSynthesisUtterance) => { queue.push(u) }),
    cancel: jest.fn(() => { queue.length = 0 }),
    resume: jest.fn(),
  }
  const states: (Speaking | null)[] = []
  const onFail = jest.fn()
  const speaker = createSpeaker({
    synth: synth as unknown as SpeechSynthesis,
    utter: (text) => ({ text }) as SpeechSynthesisUtterance,
    onChange: (state) => states.push(state),
    onFail,
  })
  const fire = (name: 'onstart' | 'onend' | 'onerror', u: SpeechSynthesisUtterance) =>
    (u[name] as unknown as (() => void) | null)?.()
  const finish = () => { const u = queue.shift()!; fire('onstart', u); fire('onend', u) }
  return { synth, queue, states, onFail, speaker, fire, finish, last: () => states.at(-1) }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

test('제목과 요약 3줄을 읽고, 발췌는 먼저 알리고, 실패한 소식은 읽지 않는다', () => {
  expect(speechText(story(1))).toEqual(['제목 1', '하나.', '둘.', '셋.'])
  expect(speechText(story(1, { basis: 'excerpt' }))[0]).toBe('발췌 기반.')
  expect(speechText(story(1, { basis: 'failed', lines: [] }))).toEqual([])
})

test('누른 즉시 한국어로 읽기 시작하고, 소식이 바뀌면 쉬었다가 알린 뒤 읽는다', () => {
  const s = setup()
  s.speaker.play([story(1), story(2, { basis: 'failed', lines: [] }), story(3)])
  // iPhone은 누른 순간에 시작한 음성만 허용한다.
  expect(s.queue.map((u) => u.text)).toEqual(['제목 1'])
  expect(s.queue[0].lang).toBe('ko-KR')
  expect(s.last()).toEqual({ id: 1, position: 1, total: 2 })

  const heard: [number, string][] = []
  let silence = 0
  while (s.last()) {
    if (s.queue.length === 0) { jest.advanceTimersByTime(50); silence += 50; continue }
    heard.push([silence, s.queue[0].text])
    silence = 0
    if (s.queue[0].text === '다음 소식입니다.') {
      expect(s.last()).toEqual({ id: 1, position: 1, total: 2 })
      s.fire('onstart', s.queue[0])
      expect(s.last()).toEqual({ id: 3, position: 2, total: 2 })
    }
    s.finish()
  }
  expect(heard).toEqual([
    [0, '제목 1'], [600, '하나.'], [350, '둘.'], [350, '셋.'],
    [1000, '다음 소식입니다.'], [350, '제목 3'], [600, '하나.'], [350, '둘.'], [350, '셋.'],
  ])
  expect(s.onFail).not.toHaveBeenCalled()
})

test('쉬는 동안 정지하면 다음 문장을 읽지 않고, 화면이 켜져도 끊지 않는다', () => {
  const s = setup()
  s.speaker.play([story(1), story(2)])
  for (let i = 0; i < 4; i++) { s.finish(); if (i < 3) jest.advanceTimersByTime(600) }
  jest.advanceTimersByTime(50)
  s.speaker.wake()
  jest.advanceTimersByTime(949)
  expect(s.last()).not.toBeNull()
  s.speaker.stop()
  jest.advanceTimersByTime(10_000)
  expect(s.queue).toEqual([])
  expect(s.onFail).not.toHaveBeenCalled()
})

test('다음은 읽던 것을 끊고 다음 소식부터 읽는다', () => {
  const s = setup()
  s.speaker.play([story(1), story(2)])
  const old = s.queue[0]
  s.speaker.next()
  expect(s.last()).toEqual({ id: 2, position: 2, total: 2 })
  jest.advanceTimersByTime(200)
  expect(s.queue.map((u) => u.text)).toEqual(['제목 2'])
  // 끊긴 음성이 뒤늦게 보내는 신호는 무시한다.
  s.fire('onerror', old)
  s.fire('onstart', old)
  expect(s.last()).toEqual({ id: 2, position: 2, total: 2 })
  s.speaker.next()
  expect(s.last()).toBeNull()
})

test('정지하면 조용해지고, 기다리던 다음 소식도 시작하지 않는다', () => {
  const s = setup()
  s.speaker.play([story(1), story(2)])
  s.speaker.next()
  s.speaker.stop()
  jest.advanceTimersByTime(10_000)
  expect(s.queue).toEqual([])
  expect(s.last()).toBeNull()
  expect(s.onFail).not.toHaveBeenCalled()
})

test('읽는 중이 아니면 정지해도 음성 기능을 건드리지 않는다', () => {
  const s = setup()
  s.speaker.stop()
  expect(s.synth.cancel).not.toHaveBeenCalled()
})

test('오류가 나거나 5초 안에 시작하지 않으면 멈추고 알린다', () => {
  const a = setup()
  a.speaker.play([story(1)])
  a.fire('onerror', a.queue[0])
  expect(a.last()).toBeNull()
  expect(a.onFail).toHaveBeenCalledTimes(1)

  const b = setup()
  b.speaker.play([story(1)])
  jest.advanceTimersByTime(5000)
  expect(b.last()).toBeNull()
  expect(b.onFail).toHaveBeenCalledTimes(1)
})

test('화면이 다시 켜지면 이어 읽고, 음성이 사라졌으면 읽는 중 표시를 끈다', () => {
  const s = setup()
  s.speaker.play([story(1)])
  s.fire('onstart', s.queue[0])
  Object.assign(s.synth, { speaking: true, paused: true })
  s.speaker.wake()
  expect(s.synth.resume).toHaveBeenCalled()
  jest.advanceTimersByTime(1000)
  expect(s.last()).not.toBeNull()
  Object.assign(s.synth, { speaking: false, paused: false })
  s.speaker.wake()
  jest.advanceTimersByTime(1000)
  expect(s.last()).toBeNull()
})
