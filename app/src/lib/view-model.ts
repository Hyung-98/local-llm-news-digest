import type { Kind, Link, Source, Status, Story } from './news'

export const SOURCE_NAME: Record<Source, string> = {
  techcrunch: 'TechCrunch', mit: 'MIT Technology Review', openai: 'OpenAI',
  decoder: 'The Decoder', deepmind: 'Google DeepMind', mistral: 'Mistral', marktechpost: 'MarkTechPost',
  huggingface: 'Hugging Face', simon: 'Simon Willison',
}
export const KIND_NAME: Record<Kind, string> = { news: '뉴스', info: '정보글' }

export type Banner = { kind: 'stale' | 'feeds' | 'pending' | 'empty'; text: string }

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
// KST에는 서머타임이 없다. 기기 시간대를 쓰지 않도록 9시간을 더한 뒤 UTC 값만 읽는다.
const KST_OFFSET_MS = 9 * HOUR_MS
// 매일 한 번 수집하므로 24시간이면 다음 수집이 끝나기 직전에 잘못 경고한다.
const STALE_MS = 25 * HOUR_MS
const WORKER_ACTIVE_MS = 60 * MINUTE_MS

export function kstDate(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10)
}

function monthDay(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`
}

function dayTitle(date: string, now: Date): string {
  if (date === kstDate(now)) return '오늘'
  if (date === kstDate(new Date(now.getTime() - DAY_MS))) return '어제'
  return monthDay(date)
}

function kstTime(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(11, 16)
}

const publishedMs = (story: Story) => (story.links[0] ? Date.parse(story.links[0].publishedAt) : 0)

export function groupByDay(stories: Story[], now: Date): { title: string; data: Story[] }[] {
  const days = new Map<string, Story[]>()
  for (const story of stories) {
    const day = days.get(story.collectedOn)
    if (day) day.push(story)
    else days.set(story.collectedOn, [story])
  }
  return [...days.keys()].sort().reverse().map((date) => ({
    title: dayTitle(date, now),
    data: (days.get(date) ?? []).sort((a, b) => publishedMs(b) - publishedMs(a) || b.id - a.id),
  }))
}

export function todayCount(stories: Story[], now: Date): number {
  const today = kstDate(now)
  return stories.filter((s) => s.collectedOn === today).length
}

export function sourceLabel(links: Link[]): string {
  const first = links[0]
  if (!first) return ''
  const others = new Set(links.map((l) => l.source)).size - 1
  return others ? `${SOURCE_NAME[first.source]} 외 ${others}곳` : SOURCE_NAME[first.source]
}

export function timeLabel(link: Link | undefined, now: Date): string {
  if (!link) return ''
  // 시각이 없는 피드는 날짜만 UTC 자정으로 들어온다.
  if (!link.hasTime) return monthDay(new Date(link.publishedAt).toISOString().slice(0, 10))
  const published = new Date(link.publishedAt)
  const elapsed = now.getTime() - published.getTime()
  if (elapsed < MINUTE_MS) return '방금'
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}분 전`
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}시간 전`
  return monthDay(kstDate(published))
}

export function metaLabel(links: Link[], now: Date): string {
  return [sourceLabel(links), timeLabel(links[0], now)].filter(Boolean).join(' · ')
}

export function basisLabel(basis: Story['basis']): string {
  if (basis === 'failed') return '요약 실패'
  return basis === 'excerpt' ? '발췌 기반' : ''
}

export function headerLabel(status: Status, todayCount: number, now: Date): string {
  if (!status.lastCollectedAt) return '아직 수집 전'
  const collected = new Date(status.lastCollectedAt)
  return `${dayTitle(kstDate(collected), now)} ${kstTime(collected)} 업데이트 · ${todayCount}건`
}

// todayCount는 보고 있는 탭의 건수다.
export function banners(status: Status, todayCount: number, now: Date, kind: Kind = 'news'): Banner[] {
  const result: Banner[] = []
  const collected = status.lastCollectedAt ? new Date(status.lastCollectedAt) : null

  if (collected && now.getTime() - collected.getTime() > STALE_MS) {
    // '오늘/어제' 대신 날짜로 쓴다. 멈춘 시점을 분명히 보여야 한다.
    result.push({ kind: 'stale', text: `수집이 멈췄습니다 · 마지막 성공 ${monthDay(kstDate(collected))} ${kstTime(collected)}` })
  }

  if (status.failedFeeds.length > 0) {
    const names = status.failedFeeds.map((source) => SOURCE_NAME[source]).join(', ')
    result.push({ kind: 'feeds', text: `일부 매체를 읽지 못했습니다 · ${names}` })
  }

  if (status.pendingCount > 0) {
    const seen = status.workerLastSeenAt
    const active = seen !== null && now.getTime() - Date.parse(seen) <= WORKER_ACTIVE_MS
    result.push({
      kind: 'pending',
      text: `요약 대기 ${status.pendingCount}건 · ${active ? '처리 중' : '컴퓨터와 Ollama가 켜져 있는지 확인하세요'}`,
    })
  } else if (todayCount === 0 && status.failedFeeds.length === 0 && collected && kstDate(collected) === kstDate(now)) {
    // 읽지 못한 매체에 새 소식이 있을 수 있으면 없다고 하지 않는다.
    result.push({ kind: 'empty', text: `오늘은 새 ${KIND_NAME[kind]}${kind === 'news' ? '가' : '이'} 없습니다` })
  }
  return result
}
