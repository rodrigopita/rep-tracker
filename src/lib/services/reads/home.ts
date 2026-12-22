import 'server-only'
import { ok } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import { asUser } from '../run'

// Reads filter by user here: until cutover the app connects as the table owner,
// which row level security does not restrict.

/** What the home screen shows. Three statements. */
export function readHome(user: SessionUser | null) {
  return asUser(user, 'readHome', async (trx, { userId }) => {
    const routines = await trx
      .selectFrom('routines')
      .select([
        'id', 'name', 'is_circuit', 'archived_at', 'created_at',
        'inter_exercise_rest_seconds', 'round_rest_seconds', 'circuit_rest_seconds',
      ])
      .where('user_id', '=', userId)
      .where('archived_at', 'is', null)
      .orderBy('created_at')
      .orderBy('id')
      .execute()

    const activeSessions = await trx
      .selectFrom('workout_sessions')
      .select(['id', 'routine_id', 'date', 'completed_at', 'created_at'])
      .where('user_id', '=', userId)
      .where('completed_at', 'is', null)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute()

    // Newest first: with two open periods on a routine, the newest one is shown.
    // The count is periodCompletedCount (lib/domain/stats) in SQL.
    const rows = await trx
      .selectFrom('routine_periods as p')
      .select(['p.id', 'p.routine_id', 'p.user_id', 'p.target_sessions', 'p.started_at', 'p.completed_at', 'p.created_at'])
      .select((eb) =>
        eb
          .selectFrom('workout_sessions as s')
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .where('s.user_id', '=', userId)
          .whereRef('s.routine_id', '=', 'p.routine_id')
          .whereRef('s.completed_at', '>=', 'p.started_at')
          .as('done'),
      )
      .where('p.user_id', '=', userId)
      .where('p.completed_at', 'is', null)
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id')
      .execute()

    const sessionCounts: Record<string, number> = {}
    const periods = rows.map(({ done, ...period }) => {
      sessionCounts[period.routine_id] ??= Number(done)
      return period
    })

    return ok({ routines, activeSessions, periods, sessionCounts })
  })
}
