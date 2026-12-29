import { act, renderRouter, screen } from 'expo-router/testing-library'
import { userEvent } from '@testing-library/react-native'
import RootLayout from '@/app/_layout'
import HomeScreen from '@/app/index'
import StoryScreen from '@/app/story/[id]'
import { fetchHome, fetchStory, type Story } from '@/lib/news'

jest.mock('@/lib/news', () => ({ fetchHome: jest.fn(), fetchStory: jest.fn() }))

const story = (over: Partial<Story> = {}): Story => ({
  id: 1, kind: 'news', titleKo: '첫 소식', lines: ['하나.', '둘.', '셋.'], basis: 'body', collectedOn: '2026-12-28',
  links: [{ source: 'techcrunch', url: 'https://example.com/a', titleOriginal: 'T', publishedAt: '2026-12-27T23:30:00Z', hasTime: true }],
  ...over,
})
const list = (stories: Story[]) => jest.mocked(fetchHome).mockResolvedValue({
  stories, status: { lastCollectedAt: '2026-12-27T20:31:00Z', workerLastSeenAt: null, pendingCount: 0, failedFeeds: [] },
})
const render = (initialUrl = '/') =>
  renderRouter({ _layout: RootLayout, index: HomeScreen, 'story/[id]': StoryScreen }, { initialUrl })
const button = (name: string) => screen.findByRole('button', { name })

let spoken: { text: string; onstart?: () => void; onend?: () => void; onerror?: () => void }[]
const web = globalThis as unknown as Record<string, unknown>
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-28T00:00:00Z') })
  spoken = []
  web.speechSynthesis = {
    speaking: true, pending: false, paused: false, resume: jest.fn(),
    speak: (u: (typeof spoken)[number]) => spoken.push(u), cancel: () => { spoken = [] },
  }
  web.SpeechSynthesisUtterance = class { constructor(public text: string) {} }
})
afterEach(() => {
  delete web.speechSynthesis
  delete web.SpeechSynthesisUtterance
  jest.useRealTimers()
})

test('보고 있는 탭의 오늘 소식만 화면 순서대로 읽고, 읽는 카드를 표시한다', async () => {
  list([
    story(), story({ id: 2, titleKo: '둘째 소식' }), story({ id: 3, titleKo: '어제 소식', collectedOn: '2026-12-27' }),
    story({ id: 4, titleKo: '정보', kind: 'info' }),
  ])
  await render()
  await userEvent.press(await button('오늘 뉴스 듣기'))
  expect(spoken.map((u) => u.text)).toEqual(['둘째 소식'])
  expect(screen.getByText('1/2')).toBeOnTheScreen()
  expect(screen.getByText('읽는 중')).toBeOnTheScreen()
  await userEvent.press(await button('다음 소식 듣기'))
  expect(screen.getByText('2/2')).toBeOnTheScreen()
  await act(async () => { jest.advanceTimersByTime(200) })
  expect(spoken.map((u) => u.text)).toEqual(['첫 소식'])
  expect(screen.queryByRole('button', { name: '다음 소식 듣기' })).toBeNull()
  await userEvent.press(await button('정지'))
  expect(spoken).toEqual([])
  expect(await button('오늘 뉴스 듣기')).toBeOnTheScreen()
})

test('탭을 바꾸거나 소식을 열면 멈춘다', async () => {
  list([story(), story({ id: 4, titleKo: '정보', kind: 'info' })])
  jest.mocked(fetchStory).mockResolvedValue(story())
  await render()
  await userEvent.press(await button('오늘 뉴스 듣기'))
  await userEvent.press(screen.getByRole('tab', { name: '정보글' }))
  expect(spoken).toEqual([])
  await userEvent.press(await button('오늘 정보글 듣기'))
  expect(spoken[0].text).toBe('정보')
  await userEvent.press(screen.getByText('정보', { exact: true }))
  expect(spoken).toEqual([])
})

test('읽을 오늘 소식이 없거나 음성 기능이 없으면 버튼이 없다', async () => {
  list([story({ basis: 'failed', lines: [] }), story({ id: 3, titleKo: '어제 소식', collectedOn: '2026-12-27' })])
  await render()
  await screen.findByText('어제 소식')
  expect(screen.queryByRole('button', { name: '오늘 뉴스 듣기' })).toBeNull()
})

test('음성 기능이 없는 기기에는 버튼이 없다', async () => {
  delete web.speechSynthesis
  list([story()])
  await render()
  await screen.findByText('첫 소식')
  expect(screen.queryByRole('button', { name: '오늘 뉴스 듣기' })).toBeNull()
})

test('상세에서는 그 소식만 읽고, 실패하면 알린다', async () => {
  jest.mocked(fetchStory).mockResolvedValue(story({ basis: 'excerpt' }))
  await render('/story/1')
  await userEvent.press(await button('듣기'))
  expect(spoken.map((u) => u.text)).toEqual(['발췌 기반.'])
  expect(screen.queryByRole('button', { name: '다음 소식 듣기' })).toBeNull()
  await act(async () => spoken[0].onerror?.())
  expect(screen.getByText('소리를 내지 못했습니다. 다시 눌러 주세요')).toBeOnTheScreen()
  expect(await button('듣기')).toBeOnTheScreen()
})
