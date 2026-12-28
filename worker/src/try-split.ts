// 매체마다 최근 글 몇 건을 실제 모델로 분류하고 요약해 파일로 남긴다. DB는 쓰지 않는다.
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { FeedItem, Source } from '../../supabase/functions/_shared/feeds.ts'
import { classify, possibleKinds, type Kind } from './classify.ts'
import { latestItems, reason, timestamp } from './compare.ts'
import { loadText, type Basis } from './extract.ts'
import { ollama, type Generate } from './llm.ts'
import { MIN_TEXT } from './process.ts'
import { summarize, type Summary } from './summarize.ts'

const PER_FEED: Record<Source, number> = {
  techcrunch: 3, mit: 3, openai: 4, decoder: 3, deepmind: 3, mistral: 2, marktechpost: 4, huggingface: 1, simon: 2,
}
const KIND_NAME: Record<Kind, string> = { news: '뉴스', info: '정보글' }

export interface Trial {
  source: Source; title: string; url: string; basis: Basis
  kind?: Kind; summary?: Summary; error?: string
}

export async function tryArticle(gen: Generate, item: FeedItem, load: typeof loadText = loadText): Promise<Trial> {
  const { text, basis } = await load(item.url, item.text)
  const trial: Trial = { source: item.source, title: item.title, url: item.url, basis }
  if (text.trim().length < MIN_TEXT) return { ...trial, error: '읽을 수 있는 글이 없다' }
  try {
    trial.kind = await classify(gen, { source: item.source, title: item.title, text })
    trial.summary = await summarize(gen, { title: item.title, text }, trial.kind)
  } catch (error) {
    trial.error = reason(error)
  }
  return trial
}

export function formatTrials(model: string, trials: Trial[], notes: string[]): string {
  const section = (heading: string, list: Trial[]) => [
    `## ${heading} ${list.length}건`,
    ...list.map((t) => [
      `### ${t.summary?.titleKo ?? t.title}`,
      `${t.source}${possibleKinds(t.source).length === 1 ? '(고정)' : ''} · ${t.basis === 'body' ? '본문' : '피드 글'} · ${t.title}\n${t.url}`,
      t.summary ? t.summary.lines.map((line, i) => `${i + 1}. ${line}`).join('\n') : `실패: ${t.error}`,
    ].join('\n\n')),
  ]
  return [
    `# 분류 시험 (${model})`,
    ...notes.map((note) => `> ${note}`),
    ...(['news', 'info'] as const).flatMap((kind) => section(KIND_NAME[kind], trials.filter((t) => t.kind === kind))),
    ...section('분류 실패', trials.filter((t) => !t.kind)),
  ].join('\n\n') + '\n'
}

async function main(): Promise<void> {
  const model = process.argv[2] || process.env.OLLAMA_MODEL
  if (!model) {
    console.error('사용법: npm run try-split -- 모델')
    process.exitCode = 1
    return
  }
  const notes: string[] = []
  const feeds = await Promise.all((Object.keys(PER_FEED) as Source[]).map(async (source) => {
    try {
      return await latestItems(source, PER_FEED[source])
    } catch (error) {
      notes.push(`${source} 피드 실패: ${reason(error)}`)
      console.error(notes.at(-1))
      return []
    }
  }))
  const items = feeds.flat()
  if (items.length === 0) throw new Error('읽은 기사가 없다')

  const gen = ollama({ url: process.env.OLLAMA_URL || 'http://127.0.0.1:11434', model })
  const file = `split-${timestamp(new Date())}.md`
  const trials: Trial[] = []
  for (const [i, item] of items.entries()) {
    const trial = await tryArticle(gen, item)
    trials.push(trial)
    console.log(`${i + 1}/${items.length} ${trial.kind ? KIND_NAME[trial.kind] : '실패'} · ${item.source} · ${item.title}`)
    // 오래 걸리므로 중간에 멈춰도 결과가 남게 매번 저장한다.
    await writeFile(file, formatTrials(model, trials, notes))
  }
  console.log(`${file}에 저장했다`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
