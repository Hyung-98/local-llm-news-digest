import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CHECKS } from '../worker/src/checks.ts'
import { compareModels, foreignText, formatReport, gpuShare, installedModels, type ArticleReport } from '../worker/src/compare.ts'
import { LlmStalledError } from '../worker/src/llm.ts'

const summary = { titleKo: '새 모델 공개', lines: ['공개했다.', '늘었다.', '심해졌다.'] as [string, string, string] }
const article = (): ArticleReport =>
  ({ source: 'mit', title: 'T', url: 'https://example.com/a', basis: 'body', text: '첫 줄\n둘째 줄', results: [] })

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

test('성공한 요약의 시간, 재시도, 채점 결과, 실패 이유, 원문을 남긴다', () => {
  const right = { name: '분류: 가', expected: 'news', got: 'news' }
  const report = formatReport(['a', 'b'], [
    { ...article(), results: [{ seconds: 2, summary, retried: true }, { seconds: 1, error: 'model not found' }] },
    { ...article(), results: [{ seconds: 4, summary }, { seconds: 1, error: 'model not found' }] },
  ], [[right, { name: '묶기: 나', expected: 'null', got: '12' }], [right]], ['mit 피드 실패: HTTP 500'], ['100%'])
  expect(report).toContain('| a | 2/2 | 1 | 0 | 3.0초 | 4.0초 | 1/1 | 0/1 | 100% |')
  expect(report).toContain('| b | 0/2 | 0 | 0 | - | - | 1/1 | 0/0 | - |')
  expect(report).toContain('- a · 묶기: 나 · 정답 null, 답 12')
  expect(report).toContain('실패: model not found')
  expect(report).toContain('2. 늘었다.')
  expect(report).toContain('mit 피드 실패: HTTP 500')
  expect(report).toContain('> 첫 줄\n> 둘째 줄')
})

test('모델 하나가 끝날 때마다 그때까지의 결과를 저장하고, 다시 시도한 요약을 표시한다', async () => {
  const articles = [article()]
  const reports: string[] = []
  let calls = 0
  await compareModels({
    models: ['a', 'b'],
    articles,
    checks: [{ name: '분류: 가', expected: 'news', run: async () => 'news' }],
    genFor: () => async () => (calls++ === 0 ? {} : summary),
    save: async (done, checks) => { reports.push(formatReport(done, articles, checks, [])) },
  })
  expect(reports).toHaveLength(2)
  expect(reports[0]).toContain('| a | 1/1 | 1 |')
  expect(reports[0]).not.toContain('| b |')
  expect(reports[1]).toContain('| b | 1/1 | 0 |')
})

test('거듭 멈추는 모델은 남은 글을 건너뛰고 다음 모델로 간다', async () => {
  const articles = [article(), article(), article(), article()]
  const stalled = vi.fn(async () => { throw new LlmStalledError('시간 초과') })
  await compareModels({
    models: ['slow', 'ok'], articles, checks: CHECKS.slice(0, 1),
    genFor: (model) => (model === 'slow' ? stalled : async () => summary),
    save: async () => {},
  })
  expect(stalled).toHaveBeenCalledTimes(2)
  expect(articles.every((a) => 'error' in a.results[0] && 'summary' in a.results[1])).toBe(true)
})

test('받아 둔 모델 중 이 컴퓨터에서 글을 쓸 수 있는 것만 고른다', async () => {
  const tags = [
    { name: 'good:30b', size: 20e9, digest: '1' },
    { name: 'good:latest', size: 20e9, digest: '1' },
    { name: 'huge:120b', size: 80e9, digest: '2' },
    { name: 'far:400b-cloud', size: 300, digest: '3' },
    { name: 'far2', size: 300, digest: '4', remote_host: 'https://ollama.com' },
    { name: 'embed', size: 1e9, digest: '5' },
    { name: 'old', size: 4e9, digest: '6' },
  ]
  const fetchFn = vi.fn(async (input: unknown, init?: RequestInit) => {
    if (String(input).endsWith('/api/tags')) return Response.json({ models: tags })
    const { model } = JSON.parse(String(init?.body))
    return Response.json(model === 'old' ? {} : { capabilities: [model === 'embed' ? 'embedding' : 'completion'] })
  }) as unknown as typeof fetch
  const { models, notes } = await installedModels({ url: 'http://x/', memory: 48e9, fetchFn })
  expect(models).toEqual(['good:30b', 'old'])
  expect(notes).toHaveLength(5)
})

test('채점 문제는 정답대로 답하는 모델에게 만점을 준다', async () => {
  for (const { name, expected, run } of CHECKS) {
    const answer = name.startsWith('분류')
      ? { kind: expected, confident: true }
      : { storyId: expected === 'null' ? null : Number(expected), confident: true }
    expect(await run(async () => answer), name).toBe(expected)
  }
})

test('요약에 섞인 한자, 가나, 키릴 문자를 찾고 보통의 표기는 넘긴다', () => {
  const lines = (...l: [string, string, string]) => ({ titleKo: '제목', lines: l })
  expect(foreignText(lines('“GPT‑6.3”을 $4.5억에 공개했다 😀', 'Café·α값 50% → 30℃', '정상이다.'))).toEqual([])
  const mixed = lines('모델을 发布했다.', 'データ를 썼다.', 'важно하다.')
  expect(foreignText(mixed)).toEqual(['发布', 'データ', 'важно'])
  const report = formatReport(['a'], [{ ...article(), results: [{ seconds: 1, summary: mixed }] }], [[]], [])
  expect(report).toContain('| a | 1/1 | 0 | 1 |')
  expect(report).toContain('- a · 1번 글 · 发布, データ, важно')
})

test('GPU에 올라간 비율을 읽고, 알 수 없으면 비워 둔다', async () => {
  const ps = (async () => Response.json({ models: [{ name: 'm:latest', size: 40, size_vram: 30 }] })) as unknown as typeof fetch
  expect(await gpuShare('http://x', 'm', ps)).toBe('75%')
  expect(await gpuShare('http://x', 'other', ps)).toBe('-')
  expect(await gpuShare('http://x', 'm', (async () => { throw new Error('x') }) as unknown as typeof fetch)).toBe('-')
})
