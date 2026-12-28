import { describe, expect, test } from 'vitest'
import { planBatch } from '../worker/src/plan.ts'
import type { PendingArticle } from '../worker/src/store.ts'

const article = (id: number, collectedOn: string, publishedAt: string): PendingArticle => ({
  id, collectedOn, publishedAt, url: `https://e.com/${id}`, title: `t${id}`, feedText: '', attempts: 0,
})
// id가 클수록 최신
const day = (date: string, count: number, from: number) =>
  Array.from({ length: count }, (_, i) =>
    article(from + i, date, `${date}T00:${String(i).padStart(2, '0')}:00+00:00`))
const TODAY = '2026-12-28'
const ids = (list: PendingArticle[]) => list.map((a) => a.id)

describe('planBatch', () => {
  test('최신 날짜부터, 날짜 안에서는 최신 기사부터', () => {
    const pending = [...day('2026-12-27', 2, 1), ...day('2026-12-28', 2, 10)]
    expect(ids(planBatch(pending, {}, TODAY).process)).toEqual([11, 10, 2, 1])
  })

  test('날짜마다 15건, 나머지는 skip', () => {
    const pending = [...day('2026-12-27', 20, 1), ...day('2026-12-28', 3, 100)]
    const plan = planBatch(pending, {}, TODAY)
    expect(plan.process).toHaveLength(18)
    expect(plan.skip.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
  })

  test('이미 처리한 건수를 뺀다', () => {
    const plan = planBatch(day('2026-12-28', 3, 1), { '2026-12-28': 14 }, TODAY)
    expect(ids(plan.process)).toEqual([3])
    expect(plan.skip).toEqual([2, 1])
  })

  test('이미 15건을 넘었으면 모두 skip', () => {
    expect(planBatch(day('2026-12-28', 2, 1), { '2026-12-28': 16 }, TODAY)).toEqual({ process: [], skip: [2, 1] })
  })

  test('앱 목록(오늘 포함 7일)에 보이지 않는 날짜의 기사는 skip', () => {
    const pending = [...day('2026-12-22', 1, 1), ...day('2026-12-21', 1, 2)]
    const plan = planBatch(pending, {}, TODAY)
    expect(ids(plan.process)).toEqual([1])
    expect(plan.skip).toEqual([2])
  })
})
