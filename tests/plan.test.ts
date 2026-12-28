import { describe, expect, test } from 'vitest'
import { planBatch } from '../worker/src/plan.ts'
import type { PendingArticle } from '../worker/src/store.ts'

const article = (id: number, collectedOn: string, publishedAt: string): PendingArticle => ({
  id, source: 'techcrunch', collectedOn, publishedAt, url: `https://e.com/${id}`, title: `t${id}`, feedText: '', attempts: 0,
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

  test('한 분류라도 자리가 있으면 분류할 때까지 남기고, 모두 차면 skip', () => {
    const pending = day('2026-12-28', 2, 1)
    expect(ids(planBatch(pending, { '2026-12-28': { news: 15, info: 4 } }, TODAY).process)).toEqual([2, 1])
    expect(planBatch(pending, { '2026-12-28': { news: 16, info: 5 } }, TODAY)).toEqual({ process: [], skip: [2, 1] })
  })

  test('정보글로 고정한 매체는 정보글 자리가 없으면 바로 skip', () => {
    const [a] = day('2026-12-28', 1, 1)
    const plan = planBatch([{ ...a, source: 'simon' }], { '2026-12-28': { news: 0, info: 5 } }, TODAY)
    expect(plan).toEqual({ process: [], skip: [1] })
  })

  test('앱 목록(오늘 포함 7일)에 보이지 않는 날짜의 기사는 skip', () => {
    const pending = [...day('2026-12-22', 1, 1), ...day('2026-12-21', 1, 2)]
    const plan = planBatch(pending, {}, TODAY)
    expect(ids(plan.process)).toEqual([1])
    expect(plan.skip).toEqual([2])
  })
})
