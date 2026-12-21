import { describe, expect, it } from 'vitest'
import { computeCurrentStreak, computeMaxStreak } from '@/lib/domain/streak'

const brt = (local: string) => new Date(`${local}-03:00`)
const threeDays = ['2026-03-08', '2026-03-09', '2026-03-10']

describe('computeCurrentStreak', () => {
  it('three straight days, checked at 23:30 BRT, returns 3', () => {
    expect(computeCurrentStreak(threeDays, brt('2026-03-10T23:30:00'))).toBe(3)
  })

  it('returns 3 at 21:00 BRT, when UTC has already turned', () => {
    expect(computeCurrentStreak(threeDays, brt('2026-03-10T21:00:00'))).toBe(3)
  })

  it('still shows a streak that ended yesterday, from midnight on', () => {
    expect(computeCurrentStreak(threeDays, brt('2026-03-11T00:00:00'))).toBe(3)
    expect(computeCurrentStreak(threeDays, brt('2026-03-11T23:59:59'))).toBe(3)
  })

  it('shows 0 for a streak that ended two days ago', () => {
    expect(computeCurrentStreak(threeDays, brt('2026-03-12T00:00:00'))).toBe(0)
  })

  it.each([
    ['month end', ['2026-04-29', '2026-04-30', '2026-05-01'], '2026-05-01'],
    ['year end', ['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01'],
    ['leap day', ['2028-02-28', '2028-02-29', '2028-03-01'], '2028-03-01'],
  ])('counts across a %s', (_, dates, day) => {
    expect(computeCurrentStreak(dates, brt(`${day}T23:30:00`))).toBe(3)
  })

  it('ignores order and repeated dates, and stops at a gap', () => {
    const dates = ['2026-03-10', '2026-03-07', '2026-03-09', '2026-03-10']
    expect(computeCurrentStreak(dates, brt('2026-03-10T12:00:00'))).toBe(2)
  })

  it('returns 0 without any training day', () => {
    expect(computeCurrentStreak([], brt('2026-03-10T12:00:00'))).toBe(0)
  })
})

describe('computeMaxStreak', () => {
  it('finds the longest run across a leap day and a year end', () => {
    expect(computeMaxStreak(['2028-03-01', '2028-02-28', '2028-02-29', '2028-05-01'])).toBe(3)
    expect(computeMaxStreak(['2026-12-31', '2027-01-01', '2027-01-03'])).toBe(2)
    expect(computeMaxStreak([])).toBe(0)
  })
})
