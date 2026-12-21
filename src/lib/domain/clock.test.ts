import { describe, expect, it } from 'vitest'
import { addDays, startOfWeek, toBrasiliaDate, today } from '@/lib/domain/clock'

// Brasília is UTC-3, so instants are spelled with an explicit offset.
const brt = (local: string) => new Date(`${local}-03:00`)

describe('today', () => {
  it('stays on the same day at 21:00 BRT, when UTC has already turned', () => {
    expect(today(brt('2026-03-10T21:00:00'))).toBe('2026-03-10')
  })

  it('turns at midnight in Brasília', () => {
    expect(today(brt('2026-03-10T23:59:59.999'))).toBe('2026-03-10')
    expect(today(brt('2026-03-11T00:00:00'))).toBe('2026-03-11')
  })

  it.each([
    ['month end', '2026-04-30T23:30:00', '2026-04-30'],
    ['year end', '2026-12-31T23:30:00', '2026-12-31'],
    ['leap day', '2028-02-29T23:30:00', '2028-02-29'],
  ])('holds at %s', (_, local, expected) => {
    expect(today(brt(local))).toBe(expected)
  })
})

describe('toBrasiliaDate', () => {
  it('converts a stored timestamptz to its Brasília date', () => {
    expect(toBrasiliaDate('2026-01-01T02:59:59+00:00')).toBe('2025-12-31')
    expect(toBrasiliaDate('2026-01-01T03:00:00Z')).toBe('2026-01-01')
  })

  it('follows the zone rules of the time, including old daylight saving', () => {
    expect(toBrasiliaDate('2018-01-01T02:30:00Z')).toBe('2018-01-01')
  })
})

describe('addDays', () => {
  it.each([
    ['2026-04-30', 1, '2026-05-01'],
    ['2026-05-01', -1, '2026-04-30'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-02-28', 1, '2026-03-01'],
  ])('%s %i day(s) is %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected)
  })
})

describe('startOfWeek', () => {
  it('returns the Sunday on or before the date, across a year end', () => {
    expect(startOfWeek('2027-01-02')).toBe('2026-12-27')
    expect(startOfWeek('2026-12-27')).toBe('2026-12-27')
  })
})
