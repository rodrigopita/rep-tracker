import 'server-only'
import { sql } from '@/lib/db'
import { newlyEarnedAchievements, type EarnedAchievement } from '@/lib/domain/achievements'
import { ok, type Result } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import { asUser } from './run'

/**
 * Awards what the user's whole history has earned and returns only what this call
 * inserted. Plain data: the title and description come from ACHIEVEMENT_DEFS.
 */
export function checkAndUnlockAchievements(
  user: SessionUser | null,
): Promise<Result<EarnedAchievement[]>> {
  return asUser(user, 'checkAndUnlockAchievements', async (trx, { userId }) => {
    // Counted in the database: loading the sets would mean thousands of rows.
    const classes = await trx
      .selectFrom('workout_sets as ws')
      .innerJoin('workout_sessions as s', 's.id', 'ws.session_id')
      .innerJoin('routine_exercises as re', 're.id', 'ws.routine_exercise_id')
      .innerJoin('exercises as e', 'e.id', 're.exercise_id')
      .innerJoin('exercise_classes as c', 'c.id', 'e.class_id')
      .where('s.user_id', '=', userId)
      .where('ws.completed', '=', true)
      .groupBy(['c.id', 'c.name'])
      .select([
        'c.id as class_id',
        'c.name as class_name',
        sql<string>`count(distinct ws.session_id)`.as('sessions'),
      ])
      .execute()

    const weighted = await trx
      .selectFrom('workout_sets as ws')
      .innerJoin('workout_sessions as s', 's.id', 'ws.session_id')
      .where('s.user_id', '=', userId)
      .where('ws.completed', '=', true)
      .where('ws.weight_kg', 'is not', null)
      .select((eb) => eb.fn.countAll().as('count'))
      .executeTakeFirstOrThrow()

    const dates = await trx
      .selectFrom('workout_sessions')
      .select('date')
      .distinct()
      .where('user_id', '=', userId)
      .where('completed_at', 'is not', null)
      .execute()

    const period = await trx
      .selectFrom('routine_periods')
      .select('id')
      .where('user_id', '=', userId)
      .where('completed_at', 'is not', null)
      .limit(1)
      .executeTakeFirst()

    const earned = await trx
      .selectFrom('user_achievements')
      .select('achievement_id')
      .where('user_id', '=', userId)
      .execute()

    const candidates = newlyEarnedAchievements(
      {
        classes: classes.map((c) => ({ ...c, sessions: Number(c.sessions) })),
        hasCompletedPeriod: !!period,
        weightedSetCount: Number(weighted.count),
        sessionDates: dates.map((s) => s.date),
      },
      new Set(earned.map((a) => a.achievement_id)),
    )
    if (!candidates.length) return ok([])

    // A concurrent call may be inserting the same rows. The same order in both
    // calls keeps them from deadlocking, and the loser inserts nothing.
    candidates.sort((a, b) => a.achievement_id.localeCompare(b.achievement_id))
    const inserted = await trx
      .insertInto('user_achievements')
      .values(candidates.map((c) => ({ user_id: userId, ...c })))
      .onConflict((oc) => oc.columns(['user_id', 'achievement_id']).doNothing())
      .returning('achievement_id')
      .execute()

    const ids = new Set(inserted.map((a) => a.achievement_id))
    return ok(candidates.filter((c) => ids.has(c.achievement_id)))
  })
}
