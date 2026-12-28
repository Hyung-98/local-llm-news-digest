import { createClient } from '@supabase/supabase-js'
import { addDays } from '../../supabase/functions/_shared/dates.ts'
import type { Source } from '../../supabase/functions/_shared/feeds.ts'
import { KINDS, type Kind } from './classify.ts'
import type { Basis } from './extract.ts'

export interface PendingArticle {
  id: number; source: Source; url: string; title: string; feedText: string
  publishedAt: string; collectedOn: string; attempts: number
}
export type Used = Record<string, Record<Kind, number>> // 수집일별, 분류별 건수
export interface Candidate { storyId: number; titleKo: string; firstLine: string; originalTitles: string[] }

// 서버에 닿지 못했다. 잠에서 깬 직후처럼 잠시 뒤면 풀릴 수 있다.
export class NetworkError extends Error {}

export interface Store {
  touch(): Promise<void>
  pending(): Promise<PendingArticle[]>
  usedByDay(days: string[]): Promise<Used>
  skip(ids: number[]): Promise<void>
  candidates(collectedOn: string, kind: Kind): Promise<Candidate[]> // 같은 분류만, 최근 소식부터
  attach(articleId: number, storyId: number): Promise<void>
  saveStory(articleId: number, s: { titleKo: string; lines: string[]; basis: Basis | 'failed'; model: string; kind: Kind }): Promise<void>
  addAttempt(articleId: number): Promise<number>
}

const MAX_ROWS = 1000 // PostgREST 기본 상한
const ID_CHUNK = 200 // id 목록은 URL에 실린다
const CANDIDATE_DAYS = 3

interface ArticleRow {
  id: number; source: Source; url: string; title_original: string; feed_text: string
  published_at: string; collected_on: string; attempts: number
}
interface StoryRow { id: number; title_ko: string; lines: string[]; articles: { title_original: string }[] }
interface Result { data: unknown; error: { code?: string; message?: string } | null; count: number | null; status: number }

export function supabaseStore(url: string, secretKey: string, fetchFn?: typeof fetch): Store {
  const db = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: fetchFn ? { fetch: fetchFn } : {},
  })

  const fail = (op: string, detail: string, Failure: new (message: string) => Error = Error) =>
    new Failure(`DB ${op} 실패: ${detail.replaceAll(secretKey, '[키]').replace(/\s+/g, ' ').slice(0, 200)}`)

  async function check<R extends Result>(op: string, query: PromiseLike<R>): Promise<R> {
    const result = await query
    const { error, status } = result
    if (error) throw fail(op, `HTTP ${status} ${error.code ?? ''} ${error.message ?? ''}`, status === 0 ? NetworkError : Error)
    return result
  }

  return {
    async touch() {
      await check('touch', db.from('app_status').update({ worker_last_seen_at: new Date().toISOString() }).eq('id', 1))
    },

    async pending() {
      const { data } = await check('pending', db.from('articles')
        .select('id,source,url,title_original,feed_text,published_at,collected_on,attempts')
        .eq('status', 'pending')
        .order('collected_on', { ascending: false })
        .order('published_at', { ascending: false })
        .limit(MAX_ROWS))
      return (data as ArticleRow[]).map((r) => ({
        id: r.id, source: r.source, url: r.url, title: r.title_original, feedText: r.feed_text,
        publishedAt: r.published_at, collectedOn: r.collected_on, attempts: r.attempts,
      }))
    },

    async usedByDay(days) {
      const used: Used = {}
      for (const day of days) {
        used[day] = { news: 0, info: 0 }
        for (const kind of KINDS) {
          const { count } = await check('usedByDay', db.from('articles')
            .select('id,stories!inner(kind)', { count: 'exact', head: true })
            .eq('collected_on', day)
            .in('status', ['done', 'failed'])
            .eq('stories.kind', kind))
          if (count === null) throw fail('usedByDay', '건수를 받지 못했다')
          used[day][kind] = count
        }
      }
      return used
    },

    async skip(ids) {
      for (let i = 0; i < ids.length; i += ID_CHUNK) {
        await check('skip', db.from('articles')
          .update({ status: 'skipped', feed_text: '' })
          .in('id', ids.slice(i, i + ID_CHUNK))
          .eq('status', 'pending'))
      }
    },

    async candidates(collectedOn, kind) {
      // 밀린 기사는 최신 날짜부터 처리하므로 뒤 날짜의 소식도 본다.
      // 요약에 실패한 소식에 묶으면 새 기사가 요약 없이 가려진다.
      const { data } = await check('candidates', db.from('stories')
        .select('id,title_ko,lines,articles(title_original)')
        .gte('collected_on', addDays(collectedOn, -CANDIDATE_DAYS))
        .lte('collected_on', addDays(collectedOn, CANDIDATE_DAYS))
        .neq('basis', 'failed')
        .eq('kind', kind)
        .order('collected_on', { ascending: false })
        .order('id', { ascending: false }))
      return (data as unknown as StoryRow[]).map((r) => ({
        storyId: r.id,
        titleKo: r.title_ko,
        firstLine: r.lines[0] ?? '',
        originalTitles: r.articles.map((a) => a.title_original),
      }))
    },

    async attach(articleId, storyId) {
      await check('attach', db.from('articles')
        .update({ status: 'done', story_id: storyId, feed_text: '' })
        .eq('id', articleId)
        .eq('status', 'pending'))
    },

    async saveStory(articleId, s) {
      await check('saveStory', db.rpc('save_story', {
        p_article_id: articleId, p_title_ko: s.titleKo, p_lines: s.lines, p_basis: s.basis, p_model: s.model,
        p_kind: s.kind,
      }))
    },

    // 잠금 때문에 worker는 하나뿐이라 읽고 쓰는 방식으로 충분하다.
    async addAttempt(articleId) {
      const { data } = await check('addAttempt', db.from('articles').select('attempts').eq('id', articleId).single())
      const attempts = (data as { attempts: number }).attempts + 1
      await check('addAttempt', db.from('articles')
        .update({ attempts })
        .eq('id', articleId)
        .eq('status', 'pending')
        .select('attempts')
        .single())
      return attempts
    },
  }
}
