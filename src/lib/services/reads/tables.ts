import 'server-only'
import { ok } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import { asUser } from '../run'

// Reads filter by user here: until cutover the app connects as the table owner,
// which row level security does not restrict.

export type HistorySet = {
  set_number: number
  actual_reps: number | null
  weight_kg: number | null
  started_at: string | null
  completed_at: string | null
  routine_exercise_id: string | null
  /** Null when the routine exercise is gone. */
  exercise: {
    display_order: number
    superset_position: number
    block_id: string | null
    variant: string
    className: string
    isTimed: boolean
  } | null
}

export type HistoryRoutine = {
  id: string
  name: string
  archived_at: string | null
  /** Finished sessions, newest first. */
  sessions: { id: string; date: string; sets: HistorySet[] }[]
}

/** Routines that have finished sessions, oldest routine first. One statement. */
export function readTables(user: SessionUser | null) {
  return asUser(user, 'readTables', async (trx, { userId }) => {
    const rows = await trx
      .selectFrom('workout_sessions as s')
      .innerJoin('routines as r', 'r.id', 's.routine_id')
      .leftJoin('workout_sets as st', 'st.session_id', 's.id')
      .leftJoin('routine_exercises as re', 're.id', 'st.routine_exercise_id')
      .leftJoin('exercises as e', 'e.id', 're.exercise_id')
      .leftJoin('exercise_classes as c', 'c.id', 'e.class_id')
      .select([
        'r.id as routine_id', 'r.name as routine_name', 'r.archived_at',
        's.id as session_id', 's.date',
        'st.id as set_id', 'st.set_number', 'st.actual_reps', 'st.weight_kg', 'st.started_at',
        'st.completed_at', 'st.routine_exercise_id',
        're.display_order', 're.superset_position', 're.block_id',
        'e.variant', 'c.name as class_name', 'c.is_timed',
      ])
      .where('s.user_id', '=', userId)
      .where('r.user_id', '=', userId)
      .where('s.completed_at', 'is not', null)
      .orderBy('r.created_at')
      .orderBy('r.id')
      .orderBy('s.date', 'desc')
      .orderBy('s.created_at', 'desc')
      .orderBy('s.id')
      .orderBy('re.display_order')
      .orderBy('re.superset_position')
      .orderBy('st.set_number')
      .orderBy('st.id')
      .execute()

    // Maps keep the order of the rows.
    const routines = new Map<string, HistoryRoutine>()
    const sessions = new Map<string, HistoryRoutine['sessions'][number]>()
    for (const row of rows) {
      let routine = routines.get(row.routine_id)
      if (!routine) {
        routine = { id: row.routine_id, name: row.routine_name, archived_at: row.archived_at, sessions: [] }
        routines.set(row.routine_id, routine)
      }
      let session = sessions.get(row.session_id)
      if (!session) {
        session = { id: row.session_id, date: row.date, sets: [] }
        sessions.set(row.session_id, session)
        routine.sessions.push(session)
      }
      if (row.set_id === null) continue // a session without sets
      session.sets.push({
        set_number: row.set_number!,
        actual_reps: row.actual_reps,
        weight_kg: row.weight_kg,
        started_at: row.started_at,
        completed_at: row.completed_at,
        routine_exercise_id: row.routine_exercise_id,
        exercise:
          row.variant === null
            ? null
            : {
                display_order: row.display_order!,
                superset_position: row.superset_position!,
                block_id: row.block_id,
                variant: row.variant,
                className: row.class_name!,
                isTimed: row.is_timed!,
              },
      })
    }

    return ok([...routines.values()])
  })
}
