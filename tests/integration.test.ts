import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { addDays, kstDate } from '../supabase/functions/_shared/dates.ts'
import { FEEDS } from '../supabase/functions/_shared/feeds.ts'
import { collect, type CollectStore } from '../supabase/functions/collect/collect.ts'
import type { Generate } from '../worker/src/llm.ts'
import { run } from '../worker/src/process.ts'
import type { Store } from '../worker/src/store.ts'

const migration = readFileSync(new URL('../supabase/migrations/20261228000001_schema.sql', import.meta.url), 'utf8')
const NOW = new Date('2026-12-27T20:30:00Z')
const HOUR = 60 * 60 * 1000

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
  await db.exec(migration)
  await db.exec('set role service_role')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await db.close()
})

const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

// PostgREST 대신 같은 일을 하는 SQL을 쓴다. 제약 조건과 save_story는 실제 스키마의 것이다.
const collectStore: CollectStore = {
  hasArticles: async (source) => (await rows('select 1 from public.articles where source = $1 limit 1', [source])).length > 0,
  insertNew: async (batch) => {
    let inserted = 0
    for (const r of batch) {
      inserted += (await rows(
        `insert into public.articles (source, url, title_original, feed_text, published_at, has_time, collected_on, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (url) do nothing returning id`,
        [r.source, r.url, r.title, r.text, r.publishedAt, r.hasTime, r.collectedOn, r.status],
      )).length
    }
    return inserted
  },
  finish: async ({ collectedAt, failedFeeds }) => {
    await rows('update public.app_status set failed_feeds = $1, last_collected_at = coalesce($2, last_collected_at)', [failedFeeds, collectedAt])
  },
}

const workerStore: Store = {
  touch: async () => { await rows('update public.app_status set worker_last_seen_at = now()') },
  pending: () => rows(
    `select id, url, title_original as title, feed_text as "feedText", published_at::text as "publishedAt",
            collected_on::text as "collectedOn", attempts from public.articles where status = 'pending'`,
  ),
  usedByDay: async (days) => Object.fromEntries((await rows<{ day: string; n: number }>(
    `select collected_on::text as day, count(*)::int as n from public.articles
     where status in ('done', 'failed') and collected_on = any($1::date[]) group by 1`, [days],
  )).map((r) => [r.day, r.n])),
  skip: async (ids) => { await rows(`update public.articles set status = 'skipped', feed_text = '' where id = any($1::bigint[])`, [ids]) },
  candidates: (day) => rows(
    `select s.id as "storyId", s.title_ko as "titleKo", s.lines[1] as "firstLine",
            array(select a.title_original from public.articles a where a.story_id = s.id) as "originalTitles"
     from public.stories s where s.basis <> 'failed' and s.collected_on between $1 and $2
     order by s.collected_on desc, s.id desc`, [addDays(day, -3), addDays(day, 3)],
  ),
  attach: async (articleId, storyId) => {
    await rows(`update public.articles set status = 'done', story_id = $2, feed_text = '' where id = $1`, [articleId, storyId])
  },
  saveStory: async (id, s) => { await rows('select public.save_story($1, $2, $3, $4, $5)', [id, s.titleKo, s.lines, s.basis, s.model]) },
  addAttempt: async (id) => (await rows<{ attempts: number }>(
    'update public.articles set attempts = attempts + 1 where id = $1 returning attempts', [id],
  ))[0].attempts,
}

const TEXT = 'A long enough excerpt that a model could summarize it.'
const item = (name: string, hours: number, text = TEXT) =>
  `<item><title>${name}</title><link>https://example.com/${name}</link><description>${text}</description>` +
  `<pubDate>${new Date(NOW.getTime() - hours * HOUR).toUTCString()}</pubDate></item>`
const rss = (...items: string[]) => `<rss version="2.0"><channel>${items.join('')}</channel></rss>`

test('두 번 수집하고 요약하면 네 가지 결과가 모두 실제 스키마에 저장된다', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const feeds = {
    [FEEDS.techcrunch]: rss(item('launch', 1), item('old', 100)),
    [FEEDS.mit]: '<html>',
    [FEEDS.openai]: rss(item('launch-again', 2), item('empty', 3, 'x'), item('broken', 4)),
  }
  const fetchFn: typeof fetch = async (input) => new Response(feeds[String(input)])

  await expect(collect({ fetchFn, store: collectStore, now: NOW })).resolves.toEqual({ inserted: 5, failedFeeds: ['mit'] })
  feeds[FEEDS.mit] = rss(item('mit-old', 72))
  const later = new Date(NOW.getTime() + HOUR)
  await expect(collect({ fetchFn, store: collectStore, now: later })).resolves.toEqual({ inserted: 1, failedFeeds: [] })
  await expect(collect({ fetchFn, store: collectStore, now: later })).resolves.toMatchObject({ inserted: 0 })

  const gen: Generate = async ({ system, user }) => {
    if (user.includes('제목: broken')) return { titleKo: 'no', lines: [] }
    if (!system.includes('같은 사건')) return { titleKo: '새 모델 공개', lines: ['공개했다.', '빨라졌다.', '출시했다.'] }
    const storyId = Number(/\[(\d+)\]/.exec(user)?.[1])
    return { storyId, confident: user.includes('제목: launch-again') }
  }
  const work = () => run({
    store: workerStore, gen, probe: async () => {}, model: 'fake', now: later,
    load: async (_url, feedText) => ({ text: feedText, basis: 'excerpt' }),
  })
  await expect(work()).resolves.toEqual({ done: 1, attached: 1, failed: 1, stopped: false })
  await expect(work()).resolves.toMatchObject({ failed: 0 })
  await expect(work()).resolves.toMatchObject({ failed: 1 })

  const stored = await rows(`
    select a.title_original as title, a.status, a.feed_text, a.attempts, a.collected_on::text as day,
           s.basis, cardinality(s.lines) as lines
    from public.articles a left join public.stories s on s.id = a.story_id order by a.title_original`)
  const row = (title: string, status: string, basis: string | null = null, lines: number | null = null, attempts = 0) =>
    ({ title, status, feed_text: '', attempts, day: kstDate(NOW), basis, lines })
  expect(stored).toEqual([
    row('broken', 'failed', 'failed', 0, 3),
    row('empty', 'failed', 'failed', 0),
    row('launch', 'done', 'excerpt', 3),
    row('launch-again', 'done', 'excerpt', 3),
    row('mit-old', 'skipped'),
    row('old', 'skipped'),
  ])
  // 묶인 두 기사는 소식 하나를 함께 쓴다.
  expect(await rows(`select count(distinct story_id)::int as stories from public.articles where status = 'done'`)).toEqual([{ stories: 1 }])
  expect(await rows('select failed_feeds, worker_last_seen_at is not null as seen from public.app_status')).toEqual([{ failed_feeds: [], seen: true }])
})
