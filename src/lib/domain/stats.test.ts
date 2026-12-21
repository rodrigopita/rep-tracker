import { describe, expect, it } from 'vitest'
import {
  averageActiveMin,
  averageDurationMin,
  currentWeek,
  mostTrainedExerciseId,
  periodCompletedCount,
  sessionDurationMs,
  topClasses,
  volume,
  weeklyBuckets,
} from '@/lib/domain/stats'
import { computeCurrentStreak } from '@/lib/domain/streak'

const at = (date: string, time: string) => `${date}T${time}-03:00`

// One fixture history. Flexão and Flexão diamante share a class; Prancha is
// timed, so its sets' actual_reps would be seconds.
const exercises = [
  { id: 'pushup', class_id: 'push' },
  { id: 'diamond', class_id: 'push' },
  { id: 'plank', class_id: 'core' },
]

const sessions = [
  { id: 's1', routine_id: 'r1', date: '2026-03-02', completed_at: at('2026-03-02', '10:40:00') },
  { id: 's2', routine_id: 'r1', date: '2026-03-09', completed_at: at('2026-03-09', '11:00:00') },
  // Logged before per-set tracking: no started_at anywhere.
  { id: 's3', routine_id: 'r2', date: '2026-03-10', completed_at: at('2026-03-10', '12:00:00') },
]

const set = (session_id: string, exercise_id: string, date: string, start: string | null, end: string) => ({
  session_id,
  exercise_id,
  started_at: start && at(date, start),
  completed_at: at(date, end),
})

const sets = [
  // s1: 10:00 to 10:30, 4 min inside sets
  set('s1', 'pushup', '2026-03-02', '10:00:00', '10:01:00'),
  set('s1', 'pushup', '2026-03-02', '10:10:00', '10:11:00'),
  set('s1', 'plank', '2026-03-02', '10:28:00', '10:30:00'),
  // s2: 10:00 to 10:50, 8 min inside sets
  set('s2', 'diamond', '2026-03-09', '10:00:00', '10:03:00'),
  set('s2', 'diamond', '2026-03-09', '10:20:00', '10:23:00'),
  set('s2', 'plank', '2026-03-09', '10:48:00', '10:50:00'),
  set('s3', 'pushup', '2026-03-10', null, '11:30:00'),
]

describe('dashboard numbers for the fixture history', () => {
  it('averages duration over the tracked sessions only', () => {
    // (30 + 50) / 2
    expect(averageDurationMin(sessions, sets)).toBe(40)
  })

  it('averages the time inside sets, timed sets included', () => {
    // (4 + 8) / 2
    expect(averageActiveMin(sets)).toBe(6)
  })

  it('finds the most trained exercise by sets', () => {
    expect(mostTrainedExerciseId(sets)).toBe('pushup')
  })

  it('ranks classes by sets, one per timed set whatever its seconds', () => {
    expect(topClasses(sets, exercises)).toEqual([
      { class_id: 'push', count: 5 },
      { class_id: 'core', count: 2 },
    ])
    expect(topClasses(sets, exercises, 1)).toEqual([{ class_id: 'push', count: 5 }])
  })

  it('counts period sessions of the routine finished since it started', () => {
    const period = { routine_id: 'r1', started_at: at('2026-03-05', '00:00:00') }
    expect(periodCompletedCount(sessions, period)).toBe(1)
  })

  it('counts the streak, the week strip and the weekly buckets', () => {
    const now = new Date(at('2026-03-10', '20:00:00'))
    expect(computeCurrentStreak(sessions.map((s) => s.date), now)).toBe(2)
    expect(currentWeek(sessions, now).filter((d) => d.hasSession).map((d) => d.date)).toEqual([
      '2026-03-09',
      '2026-03-10',
    ])
    expect(weeklyBuckets(sessions, now, 3)).toEqual([
      { weekStart: '2026-02-22', count: 0 },
      { weekStart: '2026-03-01', count: 1 },
      { weekStart: '2026-03-08', count: 2 },
    ])
  })
})

describe('weekly buckets around Sunday night in Brasília', () => {
  const trained = [{ date: '2026-03-07' }, { date: '2026-03-08' }]

  it('keeps Saturday 23:30 in the week that is ending, although UTC is on Sunday', () => {
    const now = new Date(at('2026-03-07', '23:30:00'))
    expect(weeklyBuckets(trained, now, 2)).toEqual([
      { weekStart: '2026-02-22', count: 0 },
      { weekStart: '2026-03-01', count: 1 },
    ])
  })

  it('keeps Sunday 23:30 in the week that began that day, although UTC is on Monday', () => {
    const now = new Date(at('2026-03-08', '23:30:00'))
    expect(weeklyBuckets(trained, now, 2)).toEqual([
      { weekStart: '2026-03-01', count: 1 },
      { weekStart: '2026-03-08', count: 1 },
    ])
    expect(currentWeek(trained, now)[0]).toEqual({ date: '2026-03-08', hasSession: true, isToday: true })
  })

  it('returns 12 weeks by default', () => {
    expect(weeklyBuckets([], new Date(at('2026-03-08', '23:30:00')))).toHaveLength(12)
  })
})

describe('session duration', () => {
  it('runs from the first start to the last finish, in any order', () => {
    expect(sessionDurationMs([sets[2], sets[0], sets[1]])).toBe(30 * 60_000)
  })

  it('ignores a set that was started and never finished', () => {
    const abandoned = { started_at: at('2026-03-02', '09:00:00'), completed_at: null }
    expect(sessionDurationMs([abandoned, sets[0]])).toBe(60_000)
  })

  it('is null without a start', () => {
    expect(sessionDurationMs([sets[6]])).toBeNull()
  })
})

describe('volume', () => {
  it('multiplies reps by load, skipping unloaded sets', () => {
    expect(volume([10, 8, 12], [20, 25, null], false)).toBe(400)
  })

  it('is zero for timed exercises, whose values are seconds', () => {
    expect(volume([30, 45], [10, 10], true)).toBe(0)
  })
})

describe('empty history', () => {
  it('has no numbers', () => {
    const now = new Date(at('2026-03-10', '20:00:00'))
    expect(averageDurationMin([], [])).toBeNull()
    expect(averageActiveMin([])).toBeNull()
    expect(mostTrainedExerciseId([])).toBeNull()
    expect(topClasses([], [])).toEqual([])
    expect(periodCompletedCount([], { routine_id: 'r1', started_at: at('2026-03-01', '00:00:00') })).toBe(0)
    expect(weeklyBuckets([], now).every((w) => w.count === 0)).toBe(true)
    expect(currentWeek([], now).some((d) => d.hasSession)).toBe(false)
    expect(sessionDurationMs([])).toBeNull()
    expect(volume([], [], false)).toBe(0)
  })
})
