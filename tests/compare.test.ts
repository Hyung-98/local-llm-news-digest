import { expect, test } from 'vitest'
import { formatReport } from '../worker/src/compare.ts'

test('성공 건수와 평균 시간은 성공한 것만 세고, 실패 이유를 남긴다', () => {
  const summary = { titleKo: '새 모델 공개', lines: ['공개했다.', '늘었다.', '심해졌다.'] as [string, string, string] }
  const article = { title: 'T', url: 'https://example.com/a', basis: 'body' as const }
  const report = formatReport(['a', 'b'], [
    { ...article, results: [{ seconds: 2, summary }, { seconds: 1, error: 'model not found' }] },
    { ...article, results: [{ seconds: 4, summary }, { seconds: 1, error: 'model not found' }] },
  ], ['mit 피드 실패: HTTP 500'])
  expect(report).toContain('| a | 2/2 | 3.0초 |')
  expect(report).toContain('| b | 0/2 | - |')
  expect(report).toContain('실패: model not found')
  expect(report).toContain('2. 늘었다.')
  expect(report).toContain('mit 피드 실패: HTTP 500')
})
