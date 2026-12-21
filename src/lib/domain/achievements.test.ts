import { describe, expect, it } from 'vitest'
import { newlyEarnedAchievements, type HistorySnapshot } from '@/lib/domain/achievements'

const empty: HistorySnapshot = { sets: [], hasCompletedPeriod: false, weightedSetCount: 0, sessionDates: [] }

const ids = (history: Partial<HistorySnapshot>, earned: string[] = []) =>
  newlyEarnedAchievements({ ...empty, ...history }, new Set(earned)).map((a) => a.achievement_id)

const inSessions = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ session_id: `s${i}`, class_id: 'push', class_name: 'Flexão' }))

describe('achievements', () => {
  it('earns nothing from an empty history', () => {
    expect(ids({})).toEqual([])
  })

  it.each([
    [500, ['exercise_sessions_500:push']],
    [2000, ['exercise_sessions_500:push', 'exercise_sessions_2000:push']],
    [5000, ['exercise_sessions_500:push', 'exercise_sessions_2000:push', 'exercise_sessions_5000:push']],
    [
      10000,
      [
        'exercise_sessions_500:push',
        'exercise_sessions_2000:push',
        'exercise_sessions_5000:push',
        'exercise_sessions_10000:push',
      ],
    ],
  ])('unlocks the %i-session tier at its threshold and not one below', (threshold, expected) => {
    expect(ids({ sets: inSessions(threshold) })).toEqual(expected)
    expect(ids({ sets: inSessions(threshold - 1) })).toEqual(expected.slice(0, -1))
  })

  it('counts sessions, not sets', () => {
    const sets = inSessions(499)
    expect(ids({ sets: [...sets, ...sets] })).toEqual([])
  })

  it('unlocks the first period once one is completed', () => {
    expect(ids({ hasCompletedPeriod: true })).toEqual(['first_period_completed'])
    expect(ids({ hasCompletedPeriod: false })).toEqual([])
  })

  it('unlocks the weight achievement at 10 sets', () => {
    expect(ids({ weightedSetCount: 10 })).toEqual(['weight_logged_10'])
    expect(ids({ weightedSetCount: 9 })).toEqual([])
  })

  it('unlocks the streak at 5 consecutive days, counting a repeated day once', () => {
    const four = ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']
    expect(ids({ sessionDates: [...four, '2026-03-03'] })).toEqual(['streak_5'])
    expect(ids({ sessionDates: [...four, '2026-03-02'] })).toEqual([])
  })

  it('reports what each was earned with', () => {
    const [tier] = newlyEarnedAchievements({ ...empty, sets: inSessions(501) }, new Set())
    expect(tier.metadata).toEqual({ class_id: 'push', class_name: 'Flexão', count: '501' })
  })

  it('leaves out what was already earned', () => {
    expect(
      ids({ sets: inSessions(2000), weightedSetCount: 10 }, ['exercise_sessions_500:push', 'weight_logged_10']),
    ).toEqual(['exercise_sessions_2000:push'])
  })
})
