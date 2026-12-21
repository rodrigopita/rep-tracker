import 'server-only'
import { z } from 'zod'
import { sql, type UserTransaction } from '@/lib/db'
import { addDays, today } from '@/lib/domain/clock'
import { fail, ok, type Result } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import type { WorkoutSessionWithRoutine, WorkoutSet, WorkoutSetWithExercise } from '@/lib/types'
import { asUser } from './run'

// The workout writes. Ids are made on the phone, so every call can be repeated: after a
// lost response, a double tap or hours later by offline sync. No UI concerns here.
//
// Every query filters by the user: until cutover row level security does not apply.

// Client times are kept as sent, since offline sync delivers them late. The bounds only
// reject a broken clock.
const OLDEST = '2020-01-01'
const CLOCK_SLACK_DAYS = 2

const id = z.guid()
const instant = z.iso
  .datetime({ offset: true })
  .refine((value) => {
    const time = Date.parse(value)
    return time >= Date.parse(OLDEST) && time <= Date.now() + CLOCK_SLACK_DAYS * 86_400_000
  })
  .transform((value) => new Date(value).toISOString())
const calendarDate = z.iso
  .date()
  .refine((value) => value >= OLDEST && value <= addDays(today(), CLOCK_SLACK_DAYS))

const distinct = (values: string[]) => new Set(values).size === values.length

const start = z.object({
  sessionId: id,
  routineId: id,
  date: calendarDate,
  sets: z
    .array(z.object({ id, routineExerciseId: id }))
    .max(1000)
    .refine((sets) => distinct(sets.map((s) => s.id)))
    .refine((sets) => distinct(sets.map((s) => s.routineExerciseId))),
})

const save = z
  .object({
    setId: id,
    startedAt: instant.optional(),
    completion: z
      .object({
        completedAt: instant,
        actualReps: z.int32().positive(),
        weightKg: z.number().positive().nullable(),
      })
      .optional(),
    restEndedAt: instant.optional(),
  })
  .refine((s) => s.startedAt || s.completion || s.restEndedAt)

const finish = z.object({ sessionId: id, completedAt: instant })

export type StartSessionInput = z.input<typeof start>
export type SaveSetInput = z.input<typeof save>
export type FinishSessionInput = z.input<typeof finish>

export type StoredSession = {
  id: string
  routine_id: string
  date: string
  created_at: string
  completed_at: string | null
}

export type FinishedWorkout = {
  session: StoredSession
  /** False when the session was already finished, as on a retry. */
  finishedNow: boolean
  /** The routine period this session's finish completed. A retry reports it again. */
  periodCompleted: { id: string; targetSessions: number } | null
}

const SESSION_COLUMNS = ['id', 'routine_id', 'date', 'created_at', 'completed_at'] as const

function parsed<S extends z.ZodType, T>(
  user: SessionUser | null,
  operation: string,
  schema: S,
  input: unknown,
  fn: (trx: UserTransaction, data: z.output<S>, userId: string) => Promise<Result<T>>,
) {
  return asUser(user, operation, async (trx, { userId }) => {
    const result = schema.safeParse(input)
    return result.success ? fn(trx, result.data, userId) : fail('invalid')
  })
}

/** Serializes starts and finishes of one routine. False when it isn't the user's. */
async function lockRoutine(trx: UserTransaction, routineId: string, userId: string) {
  const routine = await trx
    .selectFrom('routines')
    .select('id')
    .where('id', '=', routineId)
    .where('user_id', '=', userId)
    .forNoKeyUpdate()
    .executeTakeFirst()
  return !!routine
}

const findSession = (trx: UserTransaction, sessionId: string, userId: string) =>
  trx
    .selectFrom('workout_sessions')
    .select(SESSION_COLUMNS)
    .where('id', '=', sessionId)
    .where('user_id', '=', userId)
    .executeTakeFirst()

/** The rows a session of this routine is made of. */
const activeRows = (trx: UserTransaction, routineId: string) =>
  trx
    .selectFrom('routine_exercises')
    .select(['id', 'set_number', 'target_reps'])
    .where('routine_id', '=', routineId)
    .where('deleted_at', 'is', null)
    .where('set_number', 'is not', null)
    .orderBy('display_order')
    .orderBy('set_number')
    .orderBy('superset_position')
    .execute()

/** The ids a client needs to build the `sets` of `startSession`. */
export function getStartPlan(
  user: SessionUser | null,
  routineId: unknown,
): Promise<Result<{ routineExerciseIds: string[] }>> {
  return parsed(user, 'getStartPlan', id, routineId, async (trx, routineId, userId) => {
    const routine = await trx
      .selectFrom('routines')
      .select('id')
      .where('id', '=', routineId)
      .where('user_id', '=', userId)
      .executeTakeFirst()
    if (!routine) return fail('not_found')
    const rows = await activeRows(trx, routineId)
    return ok({ routineExerciseIds: rows.map((r) => r.id) })
  })
}

/**
 * Creates a session and its sets together. Repeating a call returns the stored session
 * unchanged. `conflict` means the list no longer matches the routine. Ids that are taken
 * by someone else give `not_found`.
 */
export async function startSession(
  user: SessionUser | null,
  input: unknown,
): Promise<Result<StoredSession>> {
  let taken = false
  const result = await parsed(user, 'startSession', start, input, async (trx, data, userId) => {
    if (!(await lockRoutine(trx, data.routineId, userId))) return fail('not_found')

    const stored = await findSession(trx, data.sessionId, userId)
    if (stored) return ok(stored)

    const rows = await activeRows(trx, data.routineId)
    const setIds = new Map(data.sets.map((s) => [s.routineExerciseId, s.id]))
    if (rows.length !== setIds.size || !rows.every((r) => setIds.has(r.id))) return fail('conflict')

    const session = await trx
      .insertInto('workout_sessions')
      .values({ id: data.sessionId, routine_id: data.routineId, date: data.date, user_id: userId })
      .onConflict((oc) => oc.column('id').doNothing())
      .returning(SESSION_COLUMNS)
      .executeTakeFirst()
    if (!session) return fail('not_found')

    if (rows.length > 0) {
      const inserted = await trx
        .insertInto('workout_sets')
        .values(
          rows.map((r) => ({
            id: setIds.get(r.id)!,
            session_id: session.id,
            routine_exercise_id: r.id,
            set_number: r.set_number!,
            target_reps: r.target_reps,
          })),
        )
        .onConflict((oc) => oc.column('id').doNothing())
        .returning('id')
        .execute()
      if (inserted.length !== rows.length) {
        taken = true
        throw new Error('set id already in use') // rolls the session back
      }
    }
    return ok(session)
  })
  return taken ? fail('not_found') : result
}

/**
 * Records what happened to one set. It also works after the session was finished.
 *
 * A stored value only moves forward, so an old retry that arrives late changes nothing:
 * - the completion (completed, reps, weight, time) is written once, by the first to arrive;
 * - startedAt: the latest one wins until the set is completed, then it only fills a blank;
 * - restEndedAt is written once.
 */
export function saveSet(user: SessionUser | null, input: unknown): Promise<Result<WorkoutSet>> {
  return parsed(user, 'saveSet', save, input, async (trx, data, userId) => {
    const { setId, startedAt, completion, restEndedAt } = data
    // Column names on the right of `set` read the row as it was before this update.
    const set = await trx
      .updateTable('workout_sets')
      .set({
        ...(startedAt && {
          started_at: sql<string>`case when completed
            then coalesce(started_at, ${startedAt}::timestamptz)
            else greatest(started_at, ${startedAt}::timestamptz) end`,
        }),
        ...(completion && {
          completed: true,
          actual_reps: sql<number>`case when completed then actual_reps else ${completion.actualReps}::int end`,
          weight_kg: sql<number>`case when completed then weight_kg else ${completion.weightKg}::numeric end`,
          completed_at: sql<string>`case when completed then completed_at else ${completion.completedAt}::timestamptz end`,
        }),
        ...(restEndedAt && {
          rest_ended_at: sql<string>`coalesce(rest_ended_at, ${restEndedAt}::timestamptz)`,
        }),
      })
      .where('id', '=', setId)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('workout_sessions')
            .select('workout_sessions.id')
            .whereRef('workout_sessions.id', '=', 'workout_sets.session_id')
            .where('workout_sessions.user_id', '=', userId),
        ),
      )
      .returningAll()
      .executeTakeFirst()
    return set ? ok(set) : fail('not_found')
  })
}

/**
 * Finishes a session and, in the same transaction, completes the routine's open period
 * once it reaches its target. The first completedAt is kept.
 */
export function finishSession(
  user: SessionUser | null,
  input: unknown,
): Promise<Result<FinishedWorkout>> {
  return parsed(user, 'finishSession', finish, input, async (trx, data, userId) => {
    const found = await findSession(trx, data.sessionId, userId)
    // Taken before any write: two finishes of a routine cannot count past each other.
    if (!found || !(await lockRoutine(trx, found.routine_id, userId))) return fail('not_found')

    const updated = await trx
      .updateTable('workout_sessions')
      .set({ completed_at: data.completedAt })
      .where('id', '=', data.sessionId)
      .where('user_id', '=', userId)
      .where('completed_at', 'is', null)
      .returning(SESSION_COLUMNS)
      .executeTakeFirst()
    const session = updated ?? (await findSession(trx, data.sessionId, userId))!

    if (updated) {
      // Counted as periodCompletedCount in domain/stats does, in SQL.
      await trx
        .updateTable('routine_periods as p')
        .set({ completed_at: session.completed_at })
        .where('p.routine_id', '=', session.routine_id)
        .where('p.user_id', '=', userId)
        .where('p.completed_at', 'is', null)
        .where(
          sql<boolean>`p.target_sessions <= (
            select count(*) from workout_sessions s
            where s.routine_id = p.routine_id and s.user_id = p.user_id
              and s.completed_at >= p.started_at)`,
        )
        .execute()
    }

    const period = await trx
      .selectFrom('routine_periods')
      .select(['id', 'target_sessions'])
      .where('routine_id', '=', session.routine_id)
      .where('user_id', '=', userId)
      .where('completed_at', '=', session.completed_at)
      .executeTakeFirst()

    return ok({
      session,
      finishedNow: !!updated,
      periodCompleted: period ? { id: period.id, targetSessions: period.target_sessions } : null,
    })
  })
}

/** A session with its routine and sets, for the workout screen. */
export function getSession(
  user: SessionUser | null,
  sessionId: unknown,
): Promise<Result<{ session: WorkoutSessionWithRoutine; sets: WorkoutSetWithExercise[] }>> {
  return parsed(user, 'getSession', id, sessionId, async (trx, sessionId, userId) => {
    const session = await findSession(trx, sessionId, userId)
    if (!session) return fail('not_found')

    const routine = await trx
      .selectFrom('routines')
      .select([
        'id', 'name', 'is_circuit', 'archived_at', 'created_at',
        'inter_exercise_rest_seconds', 'round_rest_seconds', 'circuit_rest_seconds',
      ])
      .where('id', '=', session.routine_id)
      .where('user_id', '=', userId)
      .executeTakeFirstOrThrow()

    const sets = await trx
      .selectFrom('workout_sets')
      .selectAll()
      .where('session_id', '=', session.id)
      .orderBy('set_number')
      .orderBy('id')
      .execute()

    const linkIds = sets.flatMap((s) => s.routine_exercise_id ?? [])
    const links = linkIds.length
      ? await trx
          .selectFrom('routine_exercises as re')
          .innerJoin('routines as r', 'r.id', 're.routine_id')
          .selectAll('re')
          .where('r.user_id', '=', userId)
          .where('re.id', 'in', linkIds)
          .execute()
      : []
    const exercises = links.length
      ? await trx
          .selectFrom('exercises')
          .selectAll()
          .where('id', 'in', links.map((l) => l.exercise_id))
          .execute()
      : []
    const classes = exercises.length
      ? await trx
          .selectFrom('exercise_classes')
          .selectAll()
          .where('id', 'in', exercises.map((e) => e.class_id))
          .execute()
      : []

    const planned = new Map(
      links.map((link) => {
        const exercise = exercises.find((e) => e.id === link.exercise_id)!
        const cls = classes.find((c) => c.id === exercise.class_id)!
        return [link.id, { ...link, exercises: { ...exercise, exercise_classes: cls } }]
      }),
    )

    return ok({
      session: { ...session, routines: routine },
      sets: sets.map((set) => ({
        ...set,
        routine_exercises: planned.get(set.routine_exercise_id ?? '') ?? null,
      })),
    })
  })
}
