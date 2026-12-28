import { writeFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import { FEEDS, parseFeed, type FeedItem, type Source } from '../../supabase/functions/_shared/feeds.ts'
import { CHECKS, type Check } from './checks.ts'
import { defaultKind } from './classify.ts'
import { loadText, type Basis } from './extract.ts'
import { LlmUnavailableError, ollama, ollamaProbe, type Generate } from './llm.ts'
import { summarize, type Summary } from './summarize.ts'

const PER_FEED: Partial<Record<Source, number>> = {
  techcrunch: 2, mit: 1, openai: 2, decoder: 1, deepmind: 1, marktechpost: 1, huggingface: 1, simon: 1,
}
// 모델이 메모리의 이만큼을 넘으면 GPU에 다 올라가지 못해 매우 느리다.
const MEMORY_SHARE = 0.75
// 멈춘 모델 하나가 요청마다 5분씩 기다리게 하지 않는다.
const MAX_STALLS = 2

export type ModelResult = { seconds: number } & ({ summary: Summary; retried?: boolean } | { error: string })
// 한자, 가나, 키릴 문자 등이 섞인 요약을 찾는다. 원문 표기를 따르는 로마자와 그리스 문자(수식)는 허용한다.
const FOREIGN = /[^\p{Script=Hangul}\p{Script=Latin}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}](?:[^\p{Script=Hangul}\p{Script=Latin}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}]|ー)*/gu
export const foreignText = (s: Summary): string[] => [s.titleKo, ...s.lines].join('\n').match(FOREIGN) ?? []

export interface CheckResult { name: string; expected: string; got: string }
export interface ArticleReport {
  source: Source
  title: string
  url: string
  basis: Basis
  text: string
  results: ModelResult[] // models와 같은 순서
}

const passed = (c: CheckResult) => c.got === c.expected

// checks는 models와 같은 순서
export function formatReport(models: string[], articles: ArticleReport[], checks: CheckResult[][], notes: string[], gpu: string[] = []): string {
  const rows = models.map((model, m) => {
    const ok = articles.map((a) => a.results[m]).filter((r) => 'summary' in r)
    const average = ok.length ? `${(ok.reduce((sum, r) => sum + r.seconds, 0) / ok.length).toFixed(1)}초` : '-'
    const slowest = ok.length ? `${Math.max(...ok.map((r) => r.seconds)).toFixed(1)}초` : '-'
    const score = (prefix: string) => {
      const list = checks[m].filter((c) => c.name.startsWith(prefix))
      return `${list.filter(passed).length}/${list.length}`
    }
    return `| ${model} | ${ok.length}/${articles.length} | ${ok.filter((r) => r.retried).length} | ${ok.filter((r) => foreignText(r.summary).length).length} | ${average} | ${slowest} | ${score('분류')} | ${score('묶기')} | ${gpu[m] ?? '-'} |`
  })
  const wrong = models.flatMap((model, m) =>
    checks[m].filter((c) => !passed(c)).map((c) => `- ${model} · ${c.name} · 정답 ${c.expected}, 답 ${c.got}`))
  const mixed = models.flatMap((model, m) => articles.flatMap((a, i) => {
    const r = a.results[m]
    const found = 'summary' in r ? foreignText(r.summary) : []
    return found.length ? [`- ${model} · ${i + 1}번 글 · ${found.join(', ')}`] : []
  }))
  const sections = articles.map((article, i) => {
    const results = models.map((model, m) => {
      const r = article.results[m]
      const body = 'summary' in r
        ? [`**${r.summary.titleKo}**`, '', ...r.summary.lines.map((line, n) => `${n + 1}. ${line}`)]
        : [`실패: ${r.error}`]
      return [`### ${model} (${r.seconds.toFixed(1)}초)`, '', ...body].join('\n')
    })
    const basis = article.basis === 'body' ? '본문' : '피드 글'
    return [`## ${i + 1}. ${article.title}`, `${article.source} · ${article.url}\n요약 근거: ${basis}`, ...results].join('\n\n')
  })
  const originals = articles.map((a, i) => `### 원문 ${i + 1}. ${a.title}\n\n${a.text.replace(/^/gm, '> ')}`)
  return [
    '# 모델 비교',
    ['| 모델 | 요약 성공 | 재시도 | 외국 문자 섞임 | 평균 시간 | 최장 시간 | 분류 정답 | 묶기 정답 | GPU |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...rows].join('\n'),
    '시간은 성공한 요약만 세며, 모델을 메모리에 올리는 시간은 뺀다. 분류와 묶기는 정답이 있는 지어낸 글로 채점한다. GPU가 100%보다 작으면 메모리가 모자라 느려진 것이다.',
    ...notes.map((note) => `> ${note}`),
    ...(wrong.length ? ['## 틀린 문제', wrong.join('\n')] : []),
    ...(mixed.length ? ['## 섞인 외국 문자', mixed.join('\n')] : []),
    ...sections,
    '## 대조용 원문',
    '남의 글이므로 공개하지 않는다.',
    ...originals,
  ].join('\n\n') + '\n'
}

const GB = 1e9

// 내 컴퓨터에서 돌고 글을 쓸 수 있는 모델만 고른다.
export async function installedModels(d: { url: string; memory: number; fetchFn?: typeof fetch }):
  Promise<{ models: string[]; notes: string[] }> {
  const { memory, fetchFn = fetch } = d
  const base = d.url.replace(/\/+$/, '')
  const json = async (path: string, init?: RequestInit) => {
    const response = await fetchFn(base + path, { ...init, signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`Ollama 오류 응답(HTTP ${response.status}): ${path}`)
    return response.json()
  }
  const list = await json('/api/tags') as { models: { name: string; size: number; digest: string; remote_host?: string }[] }
  const seen = new Set<string>()
  const models: string[] = []
  const notes: string[] = []
  for (const { name, size, digest, remote_host } of list.models) {
    const skip = (why: string) => notes.push(`${name} 제외: ${why}`)
    if (remote_host || /[:-]cloud$/.test(name)) { skip('내 컴퓨터가 아니라 클라우드에서 도는 모델'); continue }
    if (seen.has(digest)) { skip('이름만 다른 같은 모델'); continue }
    seen.add(digest)
    if (size > memory * MEMORY_SHARE) { skip(`메모리에 비해 크다(${(size / GB).toFixed(0)}GB)`); continue }
    const { capabilities } = await json('/api/show', { method: 'POST', body: JSON.stringify({ model: name }) }) as { capabilities?: string[] }
    if (capabilities && !capabilities.includes('completion')) { skip('글을 쓰는 모델이 아니다'); continue }
    models.push(name)
  }
  return { models, notes }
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

// 모델이 GPU 메모리에 올라간 비율. 알 수 없으면 '-'
export async function gpuShare(url: string, model: string, fetchFn: typeof fetch = fetch): Promise<string> {
  try {
    const response = await fetchFn(`${url.replace(/\/+$/, '')}/api/ps`, { signal: AbortSignal.timeout(10_000) })
    const { models } = await response.json() as { models: { name: string; size: number; size_vram: number }[] }
    const found = models.find(({ name }) => name === model || name === `${model}:latest`)
    return found?.size ? `${Math.floor((found.size_vram / found.size) * 100)}%` : '-'
  } catch {
    return '-'
  }
}

// 다음 모델이 메모리를 온전히 쓰게 바로 내린다. 실패해도 Ollama가 알아서 내리므로 넘어간다.
async function unload(url: string, model: string): Promise<void> {
  await fetch(`${url.replace(/\/+$/, '')}/api/generate`, {
    method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(30_000),
  }).catch(() => {})
}

// 모델을 번갈아 올리지 않도록 모델별로 모두 처리한다. 오래 걸리므로 모델이 끝날 때마다 저장한다.
export async function compareModels(d: {
  models: string[]
  articles: ArticleReport[]
  checks: Check[]
  genFor: (model: string) => Generate
  warmUp?: (model: string) => Promise<void>
  unload?: (model: string) => Promise<void>
  save: (finished: string[], checks: CheckResult[][]) => Promise<void>
}): Promise<void> {
  const { models, articles, checks, genFor, warmUp, unload, save } = d
  const results: CheckResult[][] = []
  for (const [m, model] of models.entries()) {
    let calls = 0
    let stalls = 0
    const generate = genFor(model)
    const gen: Generate = async (req) => {
      if (stalls >= MAX_STALLS) throw new Error('모델이 거듭 멈춰 건너뛰었다')
      calls++
      try {
        return await generate(req)
      } catch (error) {
        if (error instanceof LlmUnavailableError) stalls++
        throw error
      }
    }
    console.log(`[${m + 1}/${models.length}] ${model} 준비`)
    try {
      await warmUp?.(model)
    } catch (error) {
      stalls = MAX_STALLS
      console.error(`  실패: ${reason(error)}`)
    }
    for (const [i, article] of articles.entries()) {
      console.log(`${model} 요약 ${i + 1}/${articles.length}`)
      calls = 0
      const started = performance.now()
      const seconds = () => (performance.now() - started) / 1000
      try {
        const summary = await summarize(gen, article, defaultKind(article.source))
        article.results.push({ summary, seconds: seconds(), retried: calls > 1 })
      } catch (error) {
        article.results.push({ error: reason(error), seconds: seconds() })
        console.error(`  실패: ${reason(error)}`)
      }
    }
    console.log(`${model} 분류와 묶기 ${checks.length}문제`)
    const answers: CheckResult[] = []
    for (const { name, expected, run } of checks) {
      answers.push({ name, expected, got: await run(gen).catch((error) => `실패(${reason(error)})`) })
    }
    results.push(answers)
    await unload?.(model)
    await save(models.slice(0, m + 1), results)
  }
}

async function main(named: string[]): Promise<void> {
  const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
  const { models, notes } = named.length ? { models: named, notes: [] } : await installedModels({ url, memory: totalmem() })
  notes.forEach((note) => console.log(note))
  if (models.length === 0) throw new Error('비교할 모델이 없다')
  console.log(`비교할 모델 ${models.length}개: ${models.join(', ')}`)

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
  const articles: ArticleReport[] = []
  for (const { source, title, url, text: feedText } of items) {
    articles.push({ source, title, url, ...(await loadText(url, feedText)), results: [] })
  }

  const gpu: string[] = []
  const file = `compare-${timestamp(new Date())}.md`
  await compareModels({
    models,
    articles,
    checks: CHECKS,
    genFor: (model) => ollama({ url, model }),
    warmUp: async (model) => {
      gpu[models.indexOf(model)] = '-'
      await ollamaProbe({ url, model })()
      gpu[models.indexOf(model)] = await gpuShare(url, model)
    },
    unload: (model) => unload(url, model),
    save: (finished, checks) => writeFile(file, formatReport(finished, articles, checks, notes, gpu)),
  })
  console.log(`${file}에 저장했다`)
}

// 테스트에서 import할 때는 실행하지 않는다.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
