import { expect, test } from 'vitest'
import { addDays, kstDate } from '../supabase/functions/_shared/dates.ts'

test('KST 날짜 경계', () => {
  expect(kstDate(new Date('2026-12-27T14:59:59Z'))).toBe('2026-12-27')
  expect(kstDate(new Date('2026-12-27T15:00:00Z'))).toBe('2026-12-28')
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
})
