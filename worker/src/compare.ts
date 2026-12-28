import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { FEEDS, parseFeed, type FeedItem, type Source } from '../../supabase/functions/_shared/feeds.ts'
import { loadText, type Basis } from './extract.ts'
import { ollama, type Generate } from './llm.ts'
import { summarize, type Summary } from './summarize.ts'

const PER_FEED: Partial<Record<Source, number>> = { techcrunch: 4, mit: 3, openai: 3 }

export type ModelResult = { seconds: number } & ({ summary: Summary } | { error: string })
export interface ArticleReport {
  title: string
  url: string
  basis: Basis
  results: ModelResult[] // models와 같은 순서
}

export function formatReport(models: string[], articles: ArticleReport[], notes: string[]): string {
  const rows = models.map((model, m) => {
    const ok = articles.map((a) => a.results[m]).filter((r) => 'summary' in r)
    const average = ok.length ? `${(ok.reduce((sum, r) => sum + r.seconds, 0) / ok.length).toFixed(1)}초` : '-'
    return `| ${model} | ${ok.length}/${articles.length} | ${average} |`
  })
  const sections = articles.map((article, i) => {
    const results = models.map((model, m) => {
      const r = article.results[m]
      const body = 'summary' in r
        ? [`**${r.summary.titleKo}**`, '', ...r.summary.lines.map((line, n) => `${n + 1}. ${line}`)]
        : [`실패: ${r.error}`]
      return [`### ${model} (${r.seconds.toFixed(1)}초)`, '', ...body].join('\n')
    })
    const basis = article.basis === 'body' ? '본문' : '피드 글'
    return [`## ${i + 1}. ${article.title}`, `${article.url}\n요약 근거: ${basis}`, ...results].join('\n\n')
  })
  return [
    '# 모델 비교',
    ['| 모델 | 성공 | 평균 시간 |', '| --- | --- | --- |', ...rows].join('\n'),
    '평균은 성공한 기사만 센다. 모델마다 첫 기사 시간에는 모델을 메모리에 올리는 시간이 들어간다.',
    ...notes.map((note) => `> ${note}`),
    ...sections,
  ].join('\n\n') + '\n'
}

export async function latestItems(source: Source, count: number): Promise<FeedItem[]> {
  const response = await fetch(FEEDS[source], {
    headers: { 'User-Agent': 'ai-news-reader/1.0' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return parseFeed(source, await response.text())
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, count)
}

export const reason = (error: unknown) =>
  (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).replace(/\s+/g, ' ')

export function timestamp(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`
}

// 모델을 번갈아 올리지 않도록 모델별로 모든 기사를 처리한다. 오래 걸리므로 모델이 끝날 때마다 저장한다.
export async function compareModels(d: {
  models: string[]
  articles: (ArticleReport & { text: string })[]
  genFor: (model: string) => Generate
  save: (finished: string[]) => Promise<void>
}): Promise<void> {
  const { models, articles, genFor, save } = d
  for (const [m, model] of models.entries()) {
    const gen = genFor(model)
    for (const [i, article] of articles.entries()) {
      console.log(`${model} ${i + 1}/${articles.length}`)
      const started = performance.now()
      const seconds = () => (performance.now() - started) / 1000
      try {
        const summary = await summarize(gen, article, 'news')
        article.results.push({ summary, seconds: seconds() })
      } catch (error) {
        article.results.push({ error: reason(error), seconds: seconds() })
        console.error(`  실패: ${reason(error)}`)
      }
    }
    await save(models.slice(0, m + 1))
  }
}

async function main(models: string[]): Promise<void> {
  if (models.length === 0) {
    console.error('사용법: npm run compare -- 모델1 모델2 …')
    process.exitCode = 1
    return
  }

  const notes: string[] = []
  const items: FeedItem[] = []
  for (const source of Object.keys(PER_FEED) as Source[]) {
    try {
      items.push(...(await latestItems(source, PER_FEED[source]!)))
    } catch (error) {
      notes.push(`${source} 피드 실패: ${reason(error)}`)
      console.error(notes.at(-1))
    }
  }
  if (items.length === 0) throw new Error('읽은 기사가 없다')

  // 본문은 한 번만 읽어 모든 모델이 같은 글을 요약한다.
  const articles: (ArticleReport & { text: string })[] = []
  for (const item of items) {
    const { text, basis } = await loadText(item.url, item.text)
    articles.push({ title: item.title, url: item.url, basis, text, results: [] })
  }

  const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
  const file = `compare-${timestamp(new Date())}.md`
  await compareModels({
    models,
    articles,
    genFor: (model) => ollama({ url, model }),
    save: (finished) => writeFile(file, formatReport(finished, articles, notes)),
  })
  console.log(`${file}에 저장했다`)
}

// 테스트에서 import할 때는 실행하지 않는다.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
