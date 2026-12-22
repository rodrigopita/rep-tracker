import { describe, expect, it } from 'vitest'
import { newlyEarnedAchievements, sessionsPerClass, type HistorySnapshot } from '@/lib/domain/achievements'

const empty: HistorySnapshot = { classes: [], hasCompletedPeriod: false, weightedSetCount: 0, sessionDates: [] }

const ids = (history: Partial<HistorySnapshot>, earned: string[] = []) =>
  newlyEarnedAchievements({ ...empty, ...history }, new Set(earned)).map((a) => a.achievement_id)

const inSessions = (sessions: number) => [{ class_id: 'push', class_name: 'Flexão', sessions }]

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
    expect(ids({ classes: inSessions(threshold) })).toEqual(expected)
    expect(ids({ classes: inSessions(threshold - 1) })).toEqual(expected.slice(0, -1))
  })

  it('counts sessions per class, not sets', () => {
    const set = (session_id: string) => ({ session_id, class_id: 'push', class_name: 'Flexão' })
    expect(sessionsPerClass([set('a'), set('a'), set('b')]).get('push')).toEqual({ name: 'Flexão', count: 2 })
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
    const [tier] = newlyEarnedAchievements({ ...empty, classes: inSessions(501) }, new Set())
    expect(tier.metadata).toEqual({ class_id: 'push', class_name: 'Flexão', count: '501' })
  })

  it('leaves out what was already earned', () => {
    expect(
      ids({ classes: inSessions(2000), weightedSetCount: 10 }, ['exercise_sessions_500:push', 'weight_logged_10']),
    ).toEqual(['exercise_sessions_2000:push'])
  })
})
