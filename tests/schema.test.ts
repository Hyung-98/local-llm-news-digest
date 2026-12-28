import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { FEEDS } from '../supabase/functions/_shared/feeds.ts'

// 예약과 pg_net은 PGlite에 없어 표를 바꾸는 migration만 쓴다.
const MIGRATIONS = ['20261228063329_schema', '20261228080253_story_kind']
  .map((name) => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'))

// Supabase는 public의 새 객체에 세 역할 권한을 자동으로 준다. 흉내 내지 않으면 revoke가 빠져도 통과한다.
const supabaseDefaults = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`

const LINES = ['첫 줄이다.', '둘째 줄이다.', '셋째 줄이다.']

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(supabaseDefaults)
  for (const sql of MIGRATIONS) await db.exec(sql)
})

afterEach(async () => {
  await db.close()
})

async function insertArticle(url = 'https://example.com/a'): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `insert into public.articles
       (source, url, title_original, feed_text, published_at, has_time, collected_on)
     values ('openai', $1, 'Title', 'feed text', '2026-12-27T00:00:00Z', true, '2026-12-28')
     returning id`,
    [url],
  )
  return rows[0].id
}

async function saveStory(articleId: number, basis = 'body', lines = LINES): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    'select public.save_story($1, $2, $3, $4, $5) as id',
    [articleId, '제목', lines, basis, 'test-model'],
  )
  return rows[0].id
}

async function rows(sql: string) {
  return (await db.query(sql)).rows
}

// RLS 위반도 42501이므로, 권한 회수를 확인하려면 메시지까지 봐야 한다.
async function expectDenied(run: Promise<unknown>, target: string) {
  await expect(run).rejects.toMatchObject({
    code: '42501',
    message: expect.stringMatching(new RegExp(`^permission denied for ${target}$`)),
  })
}

test('같은 url은 두 번 저장되지 않는다', async () => {
  await insertArticle()
  await expect(insertArticle()).rejects.toMatchObject({ code: '23505' })
})

test('anon은 소식, 상태, 기사 공개 열을 읽는다', async () => {
  await saveStory(await insertArticle())
  await db.exec('set role anon')

  expect(await rows('select title_ko, lines from public.stories')).toEqual([
    { title_ko: '제목', lines: LINES },
  ])
  expect(await rows('select id from public.app_status')).toEqual([{ id: 1 }])
  expect(
    await rows(`select id, source, url, title_original, published_at, has_time,
                       collected_on, status, story_id from public.articles`),
  ).toHaveLength(1)
})

test('anon은 articles.feed_text와 attempts를 읽을 수 없다', async () => {
  await insertArticle()
  await db.exec('set role anon')

  for (const column of ['feed_text', 'attempts', '*']) {
    await expectDenied(db.query(`select ${column} from public.articles`), 'table articles')
  }
})

test.each(['anon', 'authenticated'])('%s은 세 테이블에 insert, update, delete할 수 없다', async (role) => {
  await saveStory(await insertArticle())
  await db.exec(`set role ${role}`)

  const writes = {
    stories: [
      `insert into public.stories (title_ko, lines, basis, model, collected_on)
       values ('x', array['a','b','c'], 'body', 'm', '2026-12-28')`,
      `update public.stories set title_ko = 'x'`,
      'delete from public.stories',
    ],
    articles: [
      `insert into public.articles
         (source, url, title_original, published_at, has_time, collected_on)
       values ('mit', 'https://example.com/b', 'x', now(), true, '2026-12-28')`,
      `update public.articles set status = 'skipped'`,
      'delete from public.articles',
    ],
    app_status: [
      'insert into public.app_status (id) values (1)',
      'update public.app_status set last_collected_at = now()',
      'delete from public.app_status',
    ],
  }
  for (const [table, statements] of Object.entries(writes)) {
    for (const sql of statements) await expectDenied(db.query(sql), `table ${table}`)
  }
})

test('authenticated는 세 테이블을 읽을 수 없고 save_story도 실행할 수 없다', async () => {
  const id = await insertArticle()
  await db.exec('set role authenticated')

  for (const table of ['stories', 'articles', 'app_status']) {
    await expectDenied(db.query(`select id from public.${table}`), `table ${table}`)
  }
  await expectDenied(saveStory(id), 'function save_story')
})

test('anon은 save_story를 실행할 수 없다', async () => {
  const id = await insertArticle()
  await db.exec('set role anon')

  await expectDenied(saveStory(id), 'function save_story')
})

test('service_role은 기사를 넣고 save_story를 실행하고 app_status를 갱신한다', async () => {
  await db.exec('set role service_role')

  const storyId = await saveStory(await insertArticle())
  await db.query(`update public.app_status set last_collected_at = '2026-12-28T00:00:00Z'`)

  expect(await rows('select story_id, status from public.articles')).toEqual([
    { story_id: storyId, status: 'done' },
  ])
  expect(
    await rows('select last_collected_at is not null as updated from public.app_status'),
  ).toEqual([{ updated: true }])
})

test('save_story는 소식을 만들고 기사를 done으로 바꾸고 feed_text를 비운다', async () => {
  const storyId = await saveStory(await insertArticle())

  expect(
    await rows(`select id, title_ko, lines, basis, model, collected_on::text as day
                from public.stories`),
  ).toEqual([
    { id: storyId, title_ko: '제목', lines: LINES, basis: 'body', model: 'test-model', day: '2026-12-28' },
  ])
  expect(await rows('select status, story_id, feed_text from public.articles')).toEqual([
    { status: 'done', story_id: storyId, feed_text: '' },
  ])
})

test('basis가 failed면 기사 상태는 failed', async () => {
  await saveStory(await insertArticle(), 'failed', [])

  expect(await rows('select status, feed_text from public.articles')).toEqual([
    { status: 'failed', feed_text: '' },
  ])
})

test('이미 처리된 기사에 save_story를 다시 부르면 오류이고 소식은 늘지 않는다', async () => {
  const id = await insertArticle()
  await saveStory(id)

  await expect(saveStory(id)).rejects.toThrow(`article ${id} is not pending`)
  expect(await rows('select id from public.stories')).toHaveLength(1)
})

test('failed가 아닌데 3줄이 아니면 저장이 거부된다', async () => {
  const id = await insertArticle()

  for (const basis of ['body', 'excerpt']) {
    await expect(saveStory(id, basis, ['한 줄이다.'])).rejects.toMatchObject({ code: '23514' })
  }
  expect(await rows('select id from public.stories')).toHaveLength(0)
  expect(await rows('select status from public.articles')).toEqual([{ status: 'pending' }])
})

test('failed가 아니면 NULL 줄, 2차원 배열, 빈 줄은 저장이 거부된다', async () => {
  const id = await insertArticle()
  const invalid = [
    'array[null, null, null]::text[]',
    `array['a', null, 'c']`,
    `array[['a', 'b', 'c']]`,
    `array['a', '', 'c']`,
    `'{}'::text[]`,
  ]

  for (const lines of invalid) {
    await expect(
      db.query(`select public.save_story($1, '제목', ${lines}, 'body', 'm')`, [id]),
      lines,
    ).rejects.toMatchObject({ code: '23514' })
  }
  expect(await rows('select id from public.stories')).toHaveLength(0)
})

test.each(['done', 'skipped', 'failed'])(
  'feed_text를 비우지 않으면 상태를 %s로 바꿀 수 없다',
  async (status) => {
    await insertArticle()

    await expect(
      db.query('update public.articles set status = $1', [status]),
    ).rejects.toMatchObject({ code: '23514' })

    await db.query(`update public.articles set status = $1, feed_text = ''`, [status])
    expect(await rows('select status, feed_text from public.articles')).toEqual([
      { status, feed_text: '' },
    ])
  },
)

test('anon과 authenticated는 시퀀스를 쓸 수 없다', async () => {
  const sequences = ['stories_id_seq', 'articles_id_seq']

  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`)
    for (const name of sequences) {
      await expectDenied(db.query(`select nextval('public.${name}')`), `sequence ${name}`)
    }
  }
})

test('세 테이블은 RLS가 켜져 있다', async () => {
  expect(
    await rows(`select relname, relrowsecurity from pg_class
                where relnamespace = 'public'::regnamespace and relkind = 'r'
                order by relname`),
  ).toEqual([
    { relname: 'app_status', relrowsecurity: true },
    { relname: 'articles', relrowsecurity: true },
    { relname: 'stories', relrowsecurity: true },
  ])
})

test('README의 재시도 SQL은 최근 7일의 실패한 기사만 다시 대기로 돌리고 실패한 소식을 지운다', async () => {
  const readme = readFileSync(new URL('../worker/README.md', import.meta.url), 'utf8')
  const sql = readme.match(/```sql\n([\s\S]*?)```/)?.[1]
  if (!sql) throw new Error('README에 SQL이 없다')

  const [done, recent, old] = [
    await insertArticle('https://example.com/done'),
    await insertArticle('https://example.com/recent'),
    await insertArticle('https://example.com/old'),
  ]
  await db.exec(`
    update public.articles set attempts = 3 where id = ${recent};
    update public.articles set collected_on = (now() at time zone 'Asia/Seoul')::date - 6 where id <> ${old};
    update public.articles set collected_on = (now() at time zone 'Asia/Seoul')::date - 7 where id = ${old};
  `)
  const doneStory = await saveStory(done)
  await saveStory(recent, 'failed', [])
  const oldStory = await saveStory(old, 'failed', [])
  await db.exec(sql)

  expect(await rows('select id, status, attempts, story_id from public.articles order by id')).toEqual([
    { id: done, status: 'done', attempts: 0, story_id: doneStory },
    { id: recent, status: 'pending', attempts: 0, story_id: null },
    { id: old, status: 'failed', attempts: 0, story_id: oldStory },
  ])
  expect(await rows('select id from public.stories order by id')).toEqual([{ id: doneStory }, { id: oldStory }])
  await saveStory(recent)
})

test('kind를 주지 않으면 뉴스로, 주면 그대로 저장하고, 모르는 값은 거부한다', async () => {
  const save = (id: number, kind: string) =>
    db.query(`select public.save_story($1, '제목', $2, 'body', 'm', $3)`, [id, LINES, kind])
  await saveStory(await insertArticle('https://example.com/1'))
  await save(await insertArticle('https://example.com/2'), 'info')
  await expect(save(await insertArticle('https://example.com/3'), 'other')).rejects.toMatchObject({ code: '23514' })
  await db.exec('set role anon')
  expect(await rows('select kind from public.stories order by id')).toEqual([{ kind: 'news' }, { kind: 'info' }])
})

test('이미 저장된 소식은 뉴스가 되고, 코드의 매체는 모두 저장할 수 있다', async () => {
  const old = new PGlite()
  const [before, after] = MIGRATIONS
  await old.exec(supabaseDefaults)
  await old.exec(before)
  await old.query(`insert into public.stories (title_ko, lines, basis, model, collected_on)
    values ('제목', $1, 'body', 'm', '2026-12-28')`, [LINES])
  await old.exec(after)
  expect((await old.query('select kind from public.stories')).rows).toEqual([{ kind: 'news' }])
  for (const source of Object.keys(FEEDS)) {
    await old.query(`insert into public.articles (source, url, title_original, published_at, has_time, collected_on)
      values ($1, $2, 'T', now(), true, '2026-12-28')`, [source, `https://example.com/${source}`])
  }
  await old.close()
})
