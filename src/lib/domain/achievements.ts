// Which achievements a history snapshot has newly earned. No I/O.
import { EXERCISE_TIERS, type AchievementKey } from '@/lib/achievements'
import { computeMaxStreak } from './streak'

const WEIGHTED_SETS_NEEDED = 10
const STREAK_DAYS_NEEDED = 5

export type ClassSet = {
  session_id: string
  class_id: string
  class_name: string
}

export type ClassSessions = {
  class_id: string
  class_name: string
  /** Distinct sessions with a completed set of this class. */
  sessions: number
}

export type HistorySnapshot = {
  classes: ClassSessions[]
  hasCompletedPeriod: boolean
  weightedSetCount: number
  /** Dates of completed sessions. */
  sessionDates: string[]
}

export type EarnedAchievement = {
  achievement_key: AchievementKey
  achievement_id: string
  metadata: Record<string, string>
}

/** Distinct sessions in which each exercise class was trained. */
export function sessionsPerClass(sets: ClassSet[]): Map<string, { name: string; count: number }> {
  const byClass = new Map<string, { name: string; sessions: Set<string> }>()
  for (const set of sets) {
    let entry = byClass.get(set.class_id)
    if (!entry) byClass.set(set.class_id, (entry = { name: set.class_name, sessions: new Set() }))
    entry.sessions.add(set.session_id)
  }
  return new Map([...byClass].map(([id, { name, sessions }]) => [id, { name, count: sessions.size }]))
}

export function newlyEarnedAchievements(
  history: HistorySnapshot,
  earnedIds: ReadonlySet<string>,
): EarnedAchievement[] {
  const earned: EarnedAchievement[] = []

  for (const { class_id: classId, class_name: name, sessions: count } of history.classes) {
    for (const { key, threshold } of EXERCISE_TIERS) {
      if (count >= threshold) {
        earned.push({
          achievement_key: key,
          achievement_id: `${key}:${classId}`,
          metadata: { class_id: classId, class_name: name, count: String(count) },
        })
      }
    }
  }

  if (history.hasCompletedPeriod) {
    earned.push({ achievement_key: 'first_period_completed', achievement_id: 'first_period_completed', metadata: {} })
  }

  if (history.weightedSetCount >= WEIGHTED_SETS_NEEDED) {
    earned.push({
      achievement_key: 'weight_logged_10',
      achievement_id: 'weight_logged_10',
      metadata: { count: String(history.weightedSetCount) },
    })
  }

  const maxStreak = computeMaxStreak(history.sessionDates)
  if (maxStreak >= STREAK_DAYS_NEEDED) {
    earned.push({ achievement_key: 'streak_5', achievement_id: 'streak_5', metadata: { max_streak: String(maxStreak) } })
  }

  return earned.filter((a) => !earnedIds.has(a.achievement_id))
}
