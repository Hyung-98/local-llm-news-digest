import { AppState, StyleSheet, type AppStateStatus } from 'react-native'
import { act, renderRouter, screen } from 'expo-router/testing-library'
import { userEvent } from '@testing-library/react-native'
import RootLayout from '@/app/_layout'
import HomeScreen from '@/app/index'
import { SetupError } from '@/lib/supabase'
import { fetchHome, type Status, type Story } from '@/lib/news'

jest.mock('@/lib/news', () => ({ fetchHome: jest.fn(), fetchStory: jest.fn() }))
const mockFetchHome = jest.mocked(fetchHome)

const NOW = new Date('2026-12-28T00:00:00Z') // KST 09:00

const story = (over: Partial<Story> = {}): Story => ({
  id: 7, kind: 'news', titleKo: '한국어 제목', lines: ['첫째 줄이다.', '둘째 줄이다.', '셋째 줄이다.'], basis: 'body',
  collectedOn: '2026-12-28',
  links: [{
    source: 'techcrunch', url: 'https://example.com/a', titleOriginal: 'Original title',
    publishedAt: '2026-12-27T23:30:00Z', hasTime: true,
  }],
  ...over,
})
const home = (stories: Story[], status: Partial<Status> = {}) => ({
  stories, status: { lastCollectedAt: '2026-12-27T20:31:00Z', workerLastSeenAt: null, pendingCount: 0, failedFeeds: [], ...status },
})
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

let changeAppState: (state: AppStateStatus) => void
const renderHome = () => renderRouter({ _layout: RootLayout, index: HomeScreen, 'story/[id]': () => null })
const pullToRefresh = () => userEvent.pullToRefresh(screen.getByTestId('home-list'))
const returnToApp = () => act(async () => changeAppState('active'))

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  mockFetchHome.mockReset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    changeAppState = listener as (state: AppStateStatus) => void
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>
  })
})
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

test('카드에 한국어 제목, 첫 줄, 출처, 시각만 보인다', async () => {
  mockFetchHome.mockResolvedValue(home([story()]))
  await renderHome()
  expect(await screen.findByText('한국어 제목')).toBeOnTheScreen()
  expect(screen.getByText('첫째 줄이다.')).toBeOnTheScreen()
  expect(screen.getByText('TechCrunch · 30분 전')).toBeOnTheScreen()
  expect(screen.getByText('오늘')).toBeOnTheScreen()
  expect(screen.getByText('오늘 05:31 업데이트 · 1건')).toBeOnTheScreen()
  expect(screen.queryByText('둘째 줄이다.')).toBeNull()
  expect(screen.queryByText('Original title')).toBeNull()
})

test('뉴스 탭으로 시작하고, 정보글 탭에는 정보글과 그 건수만 보인다', async () => {
  mockFetchHome.mockResolvedValue(home([
    story(), story({ id: 8, titleKo: '뉴스 둘' }), story({ id: 9, kind: 'info', titleKo: '사용법 정리' }),
  ]))
  await renderHome()
  expect(await screen.findByText('뉴스 둘')).toBeOnTheScreen()
  expect(screen.queryByText('사용법 정리')).toBeNull()
  expect(screen.getByText('오늘 05:31 업데이트 · 2건')).toBeOnTheScreen()
  expect(screen.getByRole('tab', { name: '뉴스' })).toBeSelected()
  await userEvent.press(screen.getByRole('tab', { name: '정보글' }))
  expect(screen.getByText('사용법 정리')).toBeOnTheScreen()
  expect(screen.queryByText('뉴스 둘')).toBeNull()
  expect(screen.getByText('오늘 05:31 업데이트 · 1건')).toBeOnTheScreen()
  expect(screen.getByRole('tab', { name: '정보글' })).toBeSelected()
})

test('카드를 누르면 /story/{id}로 이동', async () => {
  mockFetchHome.mockResolvedValue(home([story()]))
  const router = await renderHome()
  await userEvent.press(await screen.findByRole('button', { name: /한국어 제목/ }))
  expect(router.getPathname()).toBe('/story/7')
})

test('처음 불러오는 동안 진행 표시가 보인다', async () => {
  mockFetchHome.mockReturnValue(new Promise(() => {}))
  await renderHome()
  expect(screen.getByLabelText('소식을 불러오는 중')).toBeOnTheScreen()
})

test('불러오지 못하면 "불러오지 못했습니다"와 "다시 시도"가 보이고, 누르면 다시 요청', async () => {
  mockFetchHome.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(home([story()]))
  await renderHome()
  expect(await screen.findByText('불러오지 못했습니다')).toBeOnTheScreen()
  await userEvent.press(screen.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByText('한국어 제목')).toBeOnTheScreen()
  expect(screen.queryByText('불러오지 못했습니다')).toBeNull()
  expect(mockFetchHome).toHaveBeenCalledTimes(2)
})

test('새로고침 실패 시 기존 목록은 남고 오류가 보인다', async () => {
  mockFetchHome.mockResolvedValueOnce(home([story()])).mockRejectedValueOnce(new Error('offline'))
  await renderHome()
  await screen.findByText('한국어 제목')
  await pullToRefresh()
  expect(await screen.findByText('불러오지 못했습니다')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeOnTheScreen()
  expect(screen.getByText('한국어 제목')).toBeOnTheScreen()
})

test('앱이 다시 앞으로 나오면 새로 불러오고, 시각도 그때 기준으로 바뀐다', async () => {
  mockFetchHome.mockResolvedValue(home([story()]))
  await renderHome()
  await screen.findByText('TechCrunch · 30분 전')
  await act(async () => changeAppState('background'))
  expect(mockFetchHome).toHaveBeenCalledTimes(1)
  jest.setSystemTime(new Date(NOW.getTime() + 60 * 60 * 1000))
  await returnToApp()
  expect(await screen.findByText('TechCrunch · 1시간 전')).toBeOnTheScreen()
  expect(mockFetchHome).toHaveBeenCalledTimes(2)
})

test('늦게 도착한 이전 응답이 새 응답을 덮어쓰지 않는다', async () => {
  const older = deferred<ReturnType<typeof home>>()
  const newer = deferred<ReturnType<typeof home>>()
  mockFetchHome.mockResolvedValueOnce(home([story()]))
    .mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
  await renderHome()
  await screen.findByText('한국어 제목')
  await pullToRefresh()
  await returnToApp()
  await act(async () => newer.resolve(home([story({ titleKo: '새 응답' })])))
  await act(async () => older.resolve(home([story({ titleKo: '이전 응답' })])))
  expect(screen.getByText('새 응답')).toBeOnTheScreen()
  expect(screen.queryByText('이전 응답')).toBeNull()
})

test('늦게 도착한 이전 실패가 새 응답 위에 오류를 띄우지 않는다', async () => {
  const older = deferred<ReturnType<typeof home>>()
  mockFetchHome.mockReturnValueOnce(older.promise).mockResolvedValueOnce(home([story()]))
  await renderHome()
  await returnToApp()
  await screen.findByText('한국어 제목')
  await act(async () => older.reject(new Error('timeout')))
  expect(screen.queryByText('불러오지 못했습니다')).toBeNull()
})

test('banners가 반환한 문구를 모두 보여준다', async () => {
  mockFetchHome.mockResolvedValue(home([], { lastCollectedAt: '2026-12-25T20:31:00Z', pendingCount: 5 }))
  await renderHome()
  expect(await screen.findByText('수집이 멈췄습니다 · 마지막 성공 12월 26일 05:31')).toBeOnTheScreen()
  expect(screen.getByText('요약 대기 5건 · 컴퓨터와 Ollama가 켜져 있는지 확인하세요')).toBeOnTheScreen()
  expect(screen.queryByText('표시할 뉴스가 없습니다')).toBeNull()
})

test('읽지 못한 매체는 경고 색으로 알리고 빈 목록 안내는 띄우지 않는다', async () => {
  mockFetchHome.mockResolvedValue(home([], { lastCollectedAt: '2026-12-25T20:31:00Z', failedFeeds: ['openai', 'techcrunch'] }))
  await renderHome()
  const banner = await screen.findByText('일부 매체를 읽지 못했습니다 · OpenAI, TechCrunch')
  const stale = screen.getByText(/수집이 멈췄습니다/)
  expect(StyleSheet.flatten(banner.props.style)).toEqual(StyleSheet.flatten(stale.props.style))
  expect(screen.queryByText('오늘은 새 뉴스가 없습니다')).toBeNull()
  expect(screen.queryByText('표시할 뉴스가 없습니다')).toBeNull()
})

describe('배포용 빌드', () => {
  const globals = globalThis as { __DEV__?: boolean }
  beforeEach(() => { globals.__DEV__ = false })
  afterEach(() => { globals.__DEV__ = true })

  test('설정 오류는 내용을 보여준다', async () => {
    mockFetchHome.mockRejectedValue(new SetupError('환경 변수가 잘못됐습니다'))
    await renderHome()
    expect(await screen.findByText('환경 변수가 잘못됐습니다')).toBeOnTheScreen()
  })

  test('그 밖의 오류는 내용을 보여주지 않는다', async () => {
    mockFetchHome.mockRejectedValue(new Error('HTTP 500 detail'))
    await renderHome()
    expect(await screen.findByText('불러오지 못했습니다')).toBeOnTheScreen()
    expect(screen.queryByText('HTTP 500 detail')).toBeNull()
  })
})

test('소식도 배너도 없으면 빈 목록 안내가 보인다', async () => {
  mockFetchHome.mockResolvedValue(home([], { lastCollectedAt: null }))
  await renderHome()
  expect(await screen.findByText('표시할 뉴스가 없습니다')).toBeOnTheScreen()
})

test('basis가 failed면 카드에 "요약 실패"', async () => {
  mockFetchHome.mockResolvedValue(home([story({ titleKo: 'Original title', lines: [], basis: 'failed' })]))
  await renderHome()
  expect(await screen.findByText('Original title')).toBeOnTheScreen()
  expect(screen.getByText('요약 실패')).toBeOnTheScreen()
  expect(screen.queryByText('')).toBeNull()
})

test('excerpt 카드에는 "발췌 기반"을 띄우지 않고 첫 줄을 자르지 않고 보여준다', async () => {
  mockFetchHome.mockResolvedValue(home([story({ basis: 'excerpt' })]))
  await renderHome()
  expect((await screen.findByText('첫째 줄이다.')).props.numberOfLines).toBeUndefined()
  expect(screen.getByText('한국어 제목').props.numberOfLines).toBe(2)
  expect(screen.queryByText('발췌 기반')).toBeNull()
})

test('하루 뒤 새로고침에 실패해도 날짜, 시각, 배너는 그 시점 기준이다', async () => {
  mockFetchHome.mockResolvedValueOnce(home([story()])).mockRejectedValueOnce(new Error('offline'))
  await renderHome()
  await screen.findByText('TechCrunch · 30분 전')
  jest.setSystemTime(new Date(NOW.getTime() + 24 * 60 * 60 * 1000))
  await returnToApp()
  expect(await screen.findByText('불러오지 못했습니다')).toBeOnTheScreen()
  expect(screen.getByText('어제')).toBeOnTheScreen()
  expect(screen.queryByText('오늘')).toBeNull()
  expect(screen.getByText('TechCrunch · 12월 28일')).toBeOnTheScreen()
  expect(screen.getByText('수집이 멈췄습니다 · 마지막 성공 12월 28일 05:31')).toBeOnTheScreen()
})
