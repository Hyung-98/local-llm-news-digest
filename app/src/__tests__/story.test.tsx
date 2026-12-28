import { renderRouter, screen } from 'expo-router/testing-library'
import { userEvent } from '@testing-library/react-native'
import * as WebBrowser from 'expo-web-browser'
import RootLayout from '@/app/_layout'
import StoryScreen from '@/app/story/[id]'
import { fetchStory, type Story } from '@/lib/news'

jest.mock('@/lib/news', () => ({ fetchHome: jest.fn(), fetchStory: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))
const mockFetchStory = jest.mocked(fetchStory)
const mockOpenBrowser = jest.mocked(WebBrowser.openBrowserAsync)

const story = (over: Partial<Story> = {}): Story => ({
  id: 7, kind: 'news', titleKo: '한국어 제목', lines: ['첫째 줄이다.', '둘째 줄이다.', '셋째 줄이다.'], basis: 'body',
  collectedOn: '2026-12-28',
  links: [
    {
      source: 'techcrunch', url: 'https://example.com/tc', titleOriginal: 'TechCrunch title',
      publishedAt: '2026-12-27T19:00:00Z', hasTime: true,
    },
    {
      source: 'openai', url: 'https://example.com/oa', titleOriginal: 'OpenAI title',
      publishedAt: '2026-12-27T20:00:00Z', hasTime: true,
    },
  ],
  ...over,
})

const renderStory = (id = '7') => renderRouter(
  { _layout: RootLayout, index: () => null, 'story/[id]': StoryScreen },
  { initialUrl: `/story/${id}` },
)

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-28T00:00:00Z') })
  mockFetchStory.mockReset()
  mockOpenBrowser.mockReset().mockResolvedValue({ type: 'dismiss' } as WebBrowser.WebBrowserResult)
})
afterEach(() => jest.useRealTimers())

test('제목, 3줄, 원제, 매체별 원문 버튼', async () => {
  mockFetchStory.mockResolvedValue(story())
  await renderStory()
  expect(await screen.findByText('한국어 제목')).toBeOnTheScreen()
  for (const line of story().lines) expect(screen.getByText(line)).toBeOnTheScreen()
  expect(screen.getByText('TechCrunch 외 1곳 · 5시간 전')).toBeOnTheScreen()
  expect(screen.getByText('TechCrunch title')).toBeOnTheScreen()
  expect(screen.getByText('OpenAI title')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'TechCrunch 원문 보기' })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'OpenAI 원문 보기' })).toBeOnTheScreen()
  expect(screen.queryByText('발췌 기반')).toBeNull()
  expect(mockFetchStory).toHaveBeenCalledWith(7)
})

test('원문 버튼은 WebBrowser.openBrowserAsync(url) 호출', async () => {
  mockFetchStory.mockResolvedValue(story())
  await renderStory()
  await userEvent.press(await screen.findByRole('button', { name: 'OpenAI 원문 보기' }))
  expect(mockOpenBrowser).toHaveBeenCalledTimes(1)
  expect(mockOpenBrowser).toHaveBeenCalledWith('https://example.com/oa')
})

test('원문을 열지 못하면 안내하고, 다시 열리면 안내가 사라진다', async () => {
  mockFetchStory.mockResolvedValue(story())
  mockOpenBrowser.mockRejectedValueOnce(new Error('no browser'))
  await renderStory()
  const button = await screen.findByRole('button', { name: 'TechCrunch 원문 보기' })
  await userEvent.press(button)
  expect(await screen.findByText('원문을 열지 못했습니다')).toBeOnTheScreen()
  await userEvent.press(button)
  expect(screen.queryByText('원문을 열지 못했습니다')).toBeNull()
})

test('원문이 열려 있는 동안 또 눌러도 한 번만 연다', async () => {
  mockFetchStory.mockResolvedValue(story())
  mockOpenBrowser.mockReturnValue(new Promise(() => {}))
  await renderStory()
  await userEvent.press(await screen.findByRole('button', { name: 'TechCrunch 원문 보기' }))
  await userEvent.press(screen.getByRole('button', { name: 'OpenAI 원문 보기' }))
  expect(mockOpenBrowser).toHaveBeenCalledTimes(1)
})

test('excerpt는 "발췌 기반"', async () => {
  mockFetchStory.mockResolvedValue(story({ basis: 'excerpt' }))
  await renderStory()
  expect(await screen.findByText('발췌 기반')).toBeOnTheScreen()
})

test('failed는 "요약 실패"와 원문 버튼, 원제는 한 번만', async () => {
  mockFetchStory.mockResolvedValue(
    story({ basis: 'failed', titleKo: 'TechCrunch title', lines: [], links: story().links.slice(0, 1) }),
  )
  await renderStory()
  expect(await screen.findByText('요약 실패')).toBeOnTheScreen()
  expect(screen.getAllByText('TechCrunch title')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'TechCrunch 원문 보기' })).toBeOnTheScreen()
})

test('없는 id는 "소식을 찾을 수 없습니다"', async () => {
  mockFetchStory.mockResolvedValue(null)
  await renderStory('999')
  expect(await screen.findByText('소식을 찾을 수 없습니다')).toBeOnTheScreen()
})

test.each(['abc', '1e3', '0x10', '-1'])('형식이 잘못된 id(%s)는 요청 없이 "소식을 찾을 수 없습니다"', async (id) => {
  await renderStory(id)
  expect(await screen.findByText('소식을 찾을 수 없습니다')).toBeOnTheScreen()
  expect(mockFetchStory).not.toHaveBeenCalled()
})

test('불러오는 동안 진행 표시, 실패하면 "다시 시도"로 다시 요청', async () => {
  let fail!: (error: Error) => void
  mockFetchStory.mockReturnValueOnce(new Promise((_, reject) => { fail = reject })).mockResolvedValueOnce(story())
  await renderStory()
  expect(screen.getByLabelText('소식을 불러오는 중')).toBeOnTheScreen()
  fail(new Error('offline'))
  expect(await screen.findByText('불러오지 못했습니다')).toBeOnTheScreen()
  await userEvent.press(screen.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByText('한국어 제목')).toBeOnTheScreen()
})

test('요약은 줄마다 접근성 요소 하나이고 이름은 줄 내용뿐이다', async () => {
  mockFetchStory.mockResolvedValue(story())
  await renderStory()
  await screen.findByText('한국어 제목')
  for (const line of story().lines) {
    const row = screen.getByLabelText(line)
    expect(row.props.accessible).toBe(true)
    expect(row).toHaveAccessibleName(line)
  }
})
