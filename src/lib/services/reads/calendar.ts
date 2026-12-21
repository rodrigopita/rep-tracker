import 'server-only'
import { ok } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import type { CalendarSession } from '@/lib/types'
import { asUser } from '../run'

// Reads filter by user here: until cutover the app connects as the table owner,
// which row level security does not restrict.

/** Every finished session with its sets, newest day first. One statement. */
export function readCalendar(user: SessionUser | null) {
  return asUser(user, 'readCalendar', async (trx, { userId }) => {
    const rows = await trx
      .selectFrom('workout_sessions as s')
      .innerJoin('routines as r', 'r.id', 's.routine_id')
      .leftJoin('workout_sets as st', 'st.session_id', 's.id')
      .leftJoin('routine_exercises as re', 're.id', 'st.routine_exercise_id')
      .leftJoin('exercises as e', 'e.id', 're.exercise_id')
      .leftJoin('exercise_classes as c', 'c.id', 'e.class_id')
      .select([
        's.id as session_id', 's.date', 'r.name as routine_name',
        'st.id as set_id', 'st.routine_exercise_id', 'st.set_number', 'st.actual_reps',
        'st.weight_kg', 'st.completed',
        're.display_order', 're.superset_position', 're.block_id',
        'e.variant', 'c.name as class_name', 'c.is_timed',
      ])
      .where('s.user_id', '=', userId)
      .where('s.completed_at', 'is not', null)
      .orderBy('s.date', 'desc')
      .orderBy('s.created_at')
      .orderBy('s.id')
      .orderBy('re.display_order')
      .orderBy('st.set_number')
      .orderBy('re.superset_position')
      .orderBy('st.id')
      .execute()

    const sessions = new Map<string, CalendarSession>()
    for (const row of rows) {
      let session = sessions.get(row.session_id)
      if (!session) {
        session = { id: row.session_id, date: row.date, routines: { name: row.routine_name }, workout_sets: [] }
        sessions.set(row.session_id, session)
      }
      if (row.set_id === null) continue // a session without sets
      session.workout_sets.push({
        id: row.set_id,
        routine_exercise_id: row.routine_exercise_id,
        set_number: row.set_number!,
        actual_reps: row.actual_reps,
        weight_kg: row.weight_kg,
        completed: row.completed!,
        // Null when the routine exercise is gone.
        routine_exercises:
          row.variant === null
            ? null
            : {
                display_order: row.display_order!,
                superset_position: row.superset_position!,
                block_id: row.block_id,
                exercises: {
                  variant: row.variant,
                  exercise_classes: { name: row.class_name!, is_timed: row.is_timed! },
                },
              },
      })
    }

    return ok([...sessions.values()])
  })
}
