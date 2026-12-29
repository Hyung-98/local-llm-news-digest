import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import type { Story } from './news'

// 읽고 있는 소식. position은 1부터 센다.
export interface Speaking { id: number; position: number; total: number }

interface SpeakerOptions {
  synth: SpeechSynthesis
  utter: (text: string) => SpeechSynthesisUtterance
  onChange: (state: Speaking | null) => void
  onFail: () => void
}

// Safari는 끊은 직후에 시작한 음성을 버릴 때가 있다.
const RESTART_MS = 150
const NEXT_STORY = '다음 소식입니다.'
const STORY_REST_MS = 1000
const TITLE_REST_MS = 600
const LINE_REST_MS = 350
const START_LIMIT_MS = 5000
const WAKE_CHECK_MS = 1000

export function speechText(story: Story): string[] {
  if (story.basis === 'failed') return []
  return [...(story.basis === 'excerpt' ? ['발췌 기반.'] : []), story.titleKo, ...story.lines]
}

export function createSpeaker({ synth, utter, onChange, onFail }: SpeakerOptions) {
  let stories: Story[] = []
  let index = -1 // -1이면 읽는 중이 아니다.
  let run = 0 // 끊긴 음성이 뒤늦게 보내는 신호를 가려낸다.
  let resting = false // 문장 사이에 쉬는 중이면 음성이 없어도 정상이다.
  let timer: ReturnType<typeof setTimeout> | undefined
  // 참조가 없으면 브라우저가 음성을 지워 onend가 오지 않을 수 있다.
  let current: SpeechSynthesisUtterance | null = null

  const show = (next: number) => {
    index = next
    onChange({ id: stories[next].id, position: next + 1, total: stories.length })
  }

  const stop = () => {
    if (index < 0) return
    run++
    index = -1
    current = null
    clearTimeout(timer)
    synth.cancel()
    onChange(null)
  }

  const fail = () => {
    stop()
    onFail()
  }

  const rest = (ms: number, then: () => void) => {
    resting = true
    clearTimeout(timer)
    timer = setTimeout(then, ms)
  }

  // 한 문장씩 읽고 사이에 쉰다. iPhone은 누른 순간에 시작한 음성만 허용하지만, 한 번 허용하면 그 뒤로는 막지 않는다.
  const speakFrom = (from: number) => {
    const mine = ++run
    const parts = stories.slice(from).flatMap((story, offset) => [
      ...(offset > 0 ? [{ text: NEXT_STORY, story: from + offset, restMs: STORY_REST_MS }] : []),
      ...speechText(story).map((text) => ({
        text, story: from + offset, restMs: text === story.lines[0] ? TITLE_REST_MS : LINE_REST_MS,
      })),
    ])
    const speak = (at: number) => {
      const part = parts[at]
      const utterance = utter(part.text)
      // 목소리는 고르지 않는다. 언어만 정하면 기기에서 고른 한국어 음성을 쓴다.
      utterance.lang = 'ko-KR'
      utterance.onstart = () => {
        if (mine !== run) return
        clearTimeout(timer)
        if (index !== part.story) show(part.story)
      }
      utterance.onend = () => {
        if (mine !== run || current !== utterance) return
        if (at + 1 < parts.length) rest(parts[at + 1].restMs, () => speak(at + 1))
        else stop()
      }
      utterance.onerror = () => { if (mine === run) fail() }
      current = utterance
      resting = false
      clearTimeout(timer)
      timer = setTimeout(fail, START_LIMIT_MS)
      synth.speak(utterance)
    }
    speak(0)
  }

  return {
    stop,
    play(list: Story[]) {
      stop()
      stories = list.filter((story) => speechText(story).length > 0)
      if (stories.length === 0) return
      show(0)
      speakFrom(0)
    },
    next() {
      if (index < 0) return
      if (index + 1 >= stories.length) return stop()
      run++
      synth.cancel()
      show(index + 1)
      const from = index
      rest(RESTART_MS, () => speakFrom(from))
    },
    // 화면을 껐다 켜면 음성이 멈춰 있거나 사라졌을 수 있다.
    wake() {
      if (index < 0) return
      if (synth.paused) synth.resume()
      const mine = run
      setTimeout(() => {
        if (mine === run && !resting && !synth.speaking && !synth.pending) stop()
      }, WAKE_CHECK_MS)
    },
  }
}

const synthesis = () => (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis

// 브라우저의 음성 기능을 쓴다. 다른 화면으로 가면 멈춘다.
export function useSpeech() {
  const [speaking, setSpeaking] = useState<Speaking | null>(null)
  const [failed, setFailed] = useState(false)
  const ref = useRef<ReturnType<typeof createSpeaker> | null>(null)

  const stop = useCallback(() => ref.current?.stop(), [])
  const next = useCallback(() => ref.current?.next(), [])
  const play = useCallback((stories: Story[]) => {
    const synth = synthesis()
    if (!synth) return
    ref.current ??= createSpeaker({
      synth, utter: (text) => new SpeechSynthesisUtterance(text), onChange: setSpeaking, onFail: () => setFailed(true),
    })
    setFailed(false)
    ref.current.play(stories)
  }, [])

  useFocusEffect(useCallback(() => stop, [stop]))
  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisible = () => { if (document.visibilityState === 'visible') ref.current?.wake() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  return { supported: synthesis() !== undefined, speaking, failed, play, next, stop }
}
