import { withSupabase } from 'npm:@supabase/server@1'
import { collect, type CollectStore } from './collect.ts'

export default {
  fetch: withSupabase({ auth: 'secret' }, async (_req, ctx) => {
    const db = ctx.supabaseAdmin
    const store: CollectStore = {
      async hasArticles(source) {
        const { data, error } = await db.from('articles').select('id').eq('source', source).limit(1)
        if (error) throw new Error(`articles read: ${error.message}`)
        return data.length > 0
      },
      async insertNew(rows) {
        const { data, error } = await db
          .from('articles')
          .upsert(
            rows.map((r) => ({
              source: r.source,
              url: r.url,
              title_original: r.title,
              feed_text: r.text,
              published_at: r.publishedAt,
              has_time: r.hasTime,
              collected_on: r.collectedOn,
              status: r.status,
            })),
            { onConflict: 'url', ignoreDuplicates: true },
          )
          .select('id')
        if (error) throw new Error(`articles insert: ${error.message}`)
        return data.length
      },
      async finish({ collectedAt, failedFeeds }) {
        const { error } = await db
          .from('app_status')
          .update({ failed_feeds: failedFeeds, ...(collectedAt && { last_collected_at: collectedAt }) })
          .eq('id', 1)
        if (error) throw new Error(`app_status update: ${error.message}`)
      },
    }

    try {
      return Response.json(await collect({ fetchFn: fetch, store, now: new Date() }))
    } catch (error) {
      console.error('collect failed:', error instanceof Error ? error.message : String(error))
      return Response.json({ error: 'collect failed' }, { status: 500 })
    }
  }),
}
