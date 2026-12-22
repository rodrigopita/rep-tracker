import 'server-only'
import type { UserAchievement } from '@/lib/achievements'
import { ok } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import { asUser } from '../run'

// Reads filter by user here: until cutover the app connects as the table owner,
// which row level security does not restrict.

/** Earned achievements, and every class with the sessions that trained it. Two statements. */
export function readAchievements(user: SessionUser | null) {
  return asUser(user, 'readAchievements', async (trx, { userId }) => {
    const achievements = await trx
      .selectFrom('user_achievements')
      .select(['id', 'user_id', 'achievement_key', 'achievement_id', 'metadata', 'earned_at'])
      .where('user_id', '=', userId)
      .orderBy('earned_at', 'desc')
      .orderBy('id')
      .execute()

    // The count is sessionsPerClass (lib/domain/achievements) in SQL.
    const classes = await trx
      .selectFrom('exercise_classes as c')
      .leftJoin(
        (eb) =>
          eb
            .selectFrom('workout_sets as st')
            .innerJoin('workout_sessions as s', 's.id', 'st.session_id')
            .innerJoin('routine_exercises as re', 're.id', 'st.routine_exercise_id')
            .innerJoin('exercises as e', 'e.id', 're.exercise_id')
            .select((eb) => ['e.class_id', eb.fn.count<string>('st.session_id').distinct().as('n')])
            .where('s.user_id', '=', userId)
            .where('st.completed', '=', true)
            .groupBy('e.class_id')
            .as('trained'),
        (join) => join.onRef('trained.class_id', '=', 'c.id'),
      )
      .select(['c.id', 'c.name', 'trained.n'])
      .orderBy('c.name')
      .orderBy('c.id')
      .execute()

    return ok({
      achievements: achievements as UserAchievement[],
      classes: classes.map(({ id, name, n }) => ({ id, name, sessions: Number(n ?? 0) })),
    })
  })
}
