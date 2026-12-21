import 'server-only'
import type { UserAchievement } from '@/lib/achievements'
import { ok } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import { asUser } from '../run'

// Reads filter by user here: until cutover the app connects as the table owner,
// which row level security does not restrict.

/** The history the dashboard computes its numbers from. Five statements. */
export function readDashboard(user: SessionUser | null) {
  return asUser(user, 'readDashboard', async (trx, { userId }) => {
    const sessions = await trx
      .selectFrom('workout_sessions')
      .select(['id', 'routine_id', 'date', 'completed_at', 'created_at'])
      .where('user_id', '=', userId)
      .where('completed_at', 'is not', null)
      .orderBy('date')
      .orderBy('created_at')
      .orderBy('id')
      .execute()

    // Every finished set, with only what lib/domain/stats reads. The order decides
    // ties in the rankings: whatever was trained first wins.
    const sets = await trx
      .selectFrom('workout_sets as st')
      .innerJoin('workout_sessions as s', 's.id', 'st.session_id')
      .leftJoin('routine_exercises as re', 're.id', 'st.routine_exercise_id')
      .select(['st.session_id', 'st.started_at', 'st.completed_at', 're.exercise_id'])
      .where('s.user_id', '=', userId)
      .where('st.completed', '=', true)
      .where('st.completed_at', 'is not', null)
      .orderBy('st.completed_at')
      .orderBy('st.id')
      .execute()

    const exercises = await trx
      .selectFrom('exercises as e')
      .innerJoin('exercise_classes as c', 'c.id', 'e.class_id')
      .select(['e.id', 'e.class_id', 'e.variant', 'c.name as class_name'])
      .execute()

    const period = await trx
      .selectFrom('routine_periods as p')
      .innerJoin('routines as r', 'r.id', 'p.routine_id')
      .select(['p.routine_id', 'p.target_sessions', 'p.started_at', 'r.name as routine_name'])
      .where('p.user_id', '=', userId)
      .where('p.completed_at', 'is', null)
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id')
      .limit(1)
      .executeTakeFirst()

    const achievements = await trx
      .selectFrom('user_achievements')
      .select(['id', 'user_id', 'achievement_key', 'achievement_id', 'metadata', 'earned_at'])
      .where('user_id', '=', userId)
      .orderBy('earned_at', 'desc')
      .orderBy('id')
      .execute()

    return ok({
      sessions,
      sets,
      exercises,
      period: period ?? null,
      achievements: achievements as UserAchievement[],
    })
  })
}
