import { addDays, today } from './clock'

/**
 * Consecutive training days up to today. A streak stays alive if the last
 * training day is today or yesterday.
 */
export function computeCurrentStreak(dates: string[], now: Date = new Date()): number {
  const trained = new Set(dates)
  let cursor = today(now)
  if (!trained.has(cursor)) cursor = addDays(cursor, -1)

  let streak = 0
  while (trained.has(cursor)) {
    streak++
    cursor = addDays(cursor, -1)
  }
  return streak
}

/** Longest run of consecutive training days. */
export function computeMaxStreak(dates: string[]): number {
  const sorted = [...new Set(dates)].sort()
  let max = 0
  let current = 0
  for (let i = 0; i < sorted.length; i++) {
    current = i > 0 && addDays(sorted[i - 1], 1) === sorted[i] ? current + 1 : 1
    max = Math.max(max, current)
  }
  return max
}
