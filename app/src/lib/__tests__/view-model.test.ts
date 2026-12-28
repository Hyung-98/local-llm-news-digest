import type { Link, Source, Status, Story } from '../news'
import {
  banners, basisLabel, groupByDay, headerLabel, metaLabel, sourceLabel, SOURCE_NAME, timeLabel, todayCount,
} from '../view-model'

const now = new Date('2026-12-28T00:00:00Z') // KST 09:00
const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000
const ago = (ms: number, from = now) => new Date(from.getTime() - ms).toISOString()

const link = (publishedAt: string, source: Source = 'techcrunch', hasTime = true): Link => ({
  source, url: `https://example.com/${source}/${publishedAt}`, titleOriginal: 'title', publishedAt, hasTime,
})
const story = (id: number, collectedOn: string, links: Link[] = [link('2026-12-27T00:00:00Z')]): Story => ({
  id, kind: 'news', titleKo: `소식 ${id}`, lines: ['가', '나', '다'], basis: 'body', collectedOn, links,
})
const status = (over: Partial<Status> = {}): Status => ({
  lastCollectedAt: '2026-12-27T20:31:00Z', workerLastSeenAt: null, pendingCount: 0, failedFeeds: [], ...over,
})

test('매체 이름', () => {
  expect(SOURCE_NAME).toMatchObject({ techcrunch: 'TechCrunch', decoder: 'The Decoder', simon: 'Simon Willison' })
})

test('날짜 제목', () => {
  const groups = groupByDay([story(1, '2026-12-26'), story(2, '2026-12-28'), story(3, '2026-12-27')], now)
  expect(groups.map((g) => g.title)).toEqual(['오늘', '어제', '12월 26일'])
  expect(groups.map((g) => g.data.map((s) => s.id))).toEqual([[2], [3], [1]])
})

test('같은 날짜 안에서는 대표 링크의 발행 시각이 최신인 소식부터', () => {
  const groups = groupByDay([
    story(1, '2026-12-28', [link('2026-12-27T01:00:00Z'), link('2026-12-27T23:00:00Z', 'mit')]),
    story(2, '2026-12-28', [link('2026-12-27T02:00:00+00:00')]),
    story(3, '2026-12-28', [link('2026-12-27T01:00:00Z')]),
  ], now)
  expect(groups[0]?.data.map((s) => s.id)).toEqual([2, 3, 1])
})

test('링크가 없는 소식이 있어도 멈추지 않는다', () => {
  const groups = groupByDay([story(1, '2026-12-28', []), story(2, '2026-12-28'), story(3, '2026-12-28', [])], now)
  expect(groups[0]?.data.map((s) => s.id)).toEqual([2, 3, 1])
  expect(sourceLabel([])).toBe('')
  expect(timeLabel(undefined, now)).toBe('')
})

test('출처 표시', () => {
  const at = '2026-12-27T00:00:00Z'
  expect(sourceLabel([link(at)])).toBe('TechCrunch')
  expect(sourceLabel([link(at), link(at, 'openai')])).toBe('TechCrunch 외 1곳')
  expect(sourceLabel([link(at), link(at)])).toBe('TechCrunch')
  expect(sourceLabel([link(at, 'mit'), link(at), link(at, 'openai'), link(at)])).toBe('MIT Technology Review 외 2곳')
})

test('시각 표시', () => {
  expect(timeLabel(link(ago(30 * 1000)), now)).toBe('방금')
  expect(timeLabel(link(ago(30 * MINUTE)), now)).toBe('30분 전')
  expect(timeLabel(link(ago(5 * HOUR)), now)).toBe('5시간 전')
  expect(timeLabel(link(ago(30 * HOUR)), now)).toBe('12월 27일')
})

test('hasTime이 false면 UTC 날짜만', () => {
  expect(timeLabel(link('2026-12-23T00:00:00Z', 'openai', false), now)).toBe('12월 23일')
  expect(timeLabel(link('2026-12-23T23:00:00Z', 'openai', false), now)).toBe('12월 23일')
  expect(timeLabel(link('2026-12-23T09:00:00+09:00', 'openai', false), now)).toBe('12월 23일')
  expect(timeLabel(link('2026-12-23T00:00:00+09:00', 'openai', false), now)).toBe('12월 22일')
})

test('미래 시각은 "방금"', () => {
  expect(timeLabel(link(ago(-2 * HOUR)), now)).toBe('방금')
})

test('출처와 시각을 한 줄로 잇고, 링크가 없으면 비운다', () => {
  expect(metaLabel([link(ago(30 * MINUTE)), link(ago(10 * MINUTE), 'openai')], now)).toBe('TechCrunch 외 1곳 · 30분 전')
  expect(metaLabel([], now)).toBe('')
})

test('요약 근거 표시', () => {
  expect(basisLabel('body')).toBe('')
  expect(basisLabel('excerpt')).toBe('발췌 기반')
  expect(basisLabel('failed')).toBe('요약 실패')
})

test('상단 표시', () => {
  expect(headerLabel(status(), 7, now)).toBe('오늘 05:31 업데이트 · 7건')
  expect(headerLabel(status({ lastCollectedAt: '2026-12-26T20:31:00Z' }), 0, now)).toBe('어제 05:31 업데이트 · 0건')
  expect(headerLabel(status({ lastCollectedAt: '2026-12-25T20:31:00Z' }), 0, now)).toBe('12월 26일 05:31 업데이트 · 0건')
  expect(headerLabel(status({ lastCollectedAt: null }), 0, now)).toBe('아직 수집 전')
})

test('오늘 건수는 KST 오늘 수집한 소식만 센다', () => {
  expect(todayCount([story(1, '2026-12-28'), story(2, '2026-12-27'), story(3, '2026-12-28')], now)).toBe(2)
})

test('수집 25시간 초과면 stale', () => {
  expect(banners(status({ lastCollectedAt: '2026-12-25T20:31:00Z' }), 0, now))
    .toEqual([{ kind: 'stale', text: '수집이 멈췄습니다 · 마지막 성공 12월 26일 05:31' }])
  expect(banners(status({ lastCollectedAt: ago(24 * HOUR + 30 * MINUTE) }), 3, now)).toEqual([])
})

test('정확히 25시간이면 stale이 아니고, 1밀리초라도 넘으면 stale', () => {
  expect(banners(status({ lastCollectedAt: ago(25 * HOUR) }), 3, now)).toEqual([])
  expect(banners(status({ lastCollectedAt: ago(25 * HOUR + 1) }), 3, now)).toHaveLength(1)
})

test('수집 기록이 없으면 stale이나 empty를 띄우지 않는다', () => {
  expect(banners(status({ lastCollectedAt: null }), 0, now)).toEqual([])
})

test('대기 5건, worker 10분 전 → "요약 대기 5건 · 처리 중"', () => {
  expect(banners(status({ pendingCount: 5, workerLastSeenAt: ago(10 * MINUTE) }), 0, now))
    .toEqual([{ kind: 'pending', text: '요약 대기 5건 · 처리 중' }])
})

test('worker가 정확히 60분 전이면 "처리 중", 1밀리초라도 넘으면 아니다', () => {
  expect(banners(status({ pendingCount: 5, workerLastSeenAt: ago(60 * MINUTE) }), 0, now)[0]?.text)
    .toBe('요약 대기 5건 · 처리 중')
  expect(banners(status({ pendingCount: 5, workerLastSeenAt: ago(60 * MINUTE + 1) }), 0, now)[0]?.text)
    .toBe('요약 대기 5건 · 컴퓨터와 Ollama가 켜져 있는지 확인하세요')
})

test('대기 5건, worker 61분 전 또는 기록 없음 → "요약 대기 5건 · 컴퓨터와 Ollama가 켜져 있는지 확인하세요"', () => {
  const expected = [{ kind: 'pending', text: '요약 대기 5건 · 컴퓨터와 Ollama가 켜져 있는지 확인하세요' }]
  expect(banners(status({ pendingCount: 5, workerLastSeenAt: ago(61 * MINUTE) }), 0, now)).toEqual(expected)
  expect(banners(status({ pendingCount: 5 }), 0, now)).toEqual(expected)
})

test('오늘 수집했고 대기 0, 소식 0 → "오늘은 새 뉴스가 없습니다"', () => {
  expect(banners(status(), 0, now)).toEqual([{ kind: 'empty', text: '오늘은 새 뉴스가 없습니다' }])
  expect(banners(status(), 0, now, 'info')).toEqual([{ kind: 'empty', text: '오늘은 새 정보글이 없습니다' }])
})

test('읽지 못한 매체가 있으면 이름을 알리고, "오늘은 새 뉴스가 없습니다"는 띄우지 않는다', () => {
  expect(banners(status({ failedFeeds: ['openai', 'techcrunch'] }), 0, now))
    .toEqual([{ kind: 'feeds', text: '일부 매체를 읽지 못했습니다 · OpenAI, TechCrunch' }])
  expect(banners(status({ failedFeeds: ['mit'], pendingCount: 2 }), 3, now).map((b) => b.kind)).toEqual(['feeds', 'pending'])
})

test('새벽 03:00 KST, 오늘 수집 전이면 empty를 띄우지 않는다', () => {
  const dawn = new Date('2026-12-27T18:00:00Z')
  expect(banners(status({ lastCollectedAt: '2026-12-26T20:31:00Z' }), 0, dawn)).toEqual([])
})

test('기기 시간대가 달라도 결과가 같다', () => {
  // UTC 날짜와 KST 날짜가 다른 시각
  const late = new Date('2026-12-31T15:30:00Z')
  expect(headerLabel(status({ lastCollectedAt: '2026-12-31T15:05:00Z' }), 1, late)).toBe('오늘 00:05 업데이트 · 1건')
  expect(groupByDay([story(1, '2027-01-01'), story(2, '2026-12-31')], late).map((g) => g.title)).toEqual(['오늘', '어제'])
})
