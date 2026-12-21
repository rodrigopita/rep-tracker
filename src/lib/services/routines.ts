import 'server-only'
import { z } from 'zod'
import { sql, type UserTransaction } from '@/lib/db'
import { fail, ok, type Result } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import type { ExerciseWithClass, Routine, RoutineExerciseWithExercise } from '@/lib/types'
import { asUser } from './run'

// Every query filters by the user (routine_exercises through their routine): until cutover
// the app connects as the table owner, which row level security does not restrict.

const ROUTINE_COLUMNS = [
  'id',
  'name',
  'is_circuit',
  'archived_at',
  'created_at',
  'inter_exercise_rest_seconds',
  'round_rest_seconds',
  'circuit_rest_seconds',
] as const

const id = z.guid()
const name = z.string().trim().min(1).max(200)
const seconds = z.number().int().min(0).max(1_000_000).nullable()
const side = {
  classId: id,
  targetReps: z.number().int().min(1).max(1_000_000),
  targetSeconds: seconds,
}
type Side = { classId: string; targetReps: number; targetSeconds: number | null }
const set = z.object({
  id,
  exerciseId: id,
  secondaryId: id.optional(),
  secondaryExerciseId: id.optional(),
})
const block = z.object({
  ...side,
  blockId: id,
  restSeconds: seconds,
  secondary: z.object(side).optional(),
  sets: z.array(set).min(1).max(100),
})

const unique = (values: string[]) => new Set(values).size === values.length

const draft = z
  .object({
    routineId: id,
    /** The client made routineId and nothing was saved under it yet, as far as it knows. */
    isNew: z.boolean(),
    name,
    isCircuit: z.boolean(),
    interExerciseRestSeconds: seconds,
    roundRestSeconds: seconds,
    circuitRestSeconds: seconds,
    /** Goal of the first period; only read when creating. */
    targetSessions: z.number().int().min(1).max(1_000_000).nullable(),
    /** Classes typed into the picker, each with the one variant it starts with. */
    newClasses: z
      .array(z.object({ id, name, variant: z.object({ id, name }) }))
      .max(100),
    blocks: z.array(block).max(100),
  })
  .refine((d) => unique(d.blocks.map((b) => b.blockId)))
  .refine((d) =>
    unique(d.blocks.flatMap((b) => b.sets.flatMap((s) => [s.id, s.secondaryId ?? []].flat()))),
  )
  .refine((d) =>
    d.blocks.every((b) =>
      b.sets.every((s) => !b.secondary || (s.secondaryId && s.secondaryExerciseId)),
    ),
  )

export type RoutineDraft = z.input<typeof draft>

export function listRoutines(
  user: SessionUser | null,
): Promise<Result<{ active: Routine[]; archived: Routine[] }>> {
  return asUser(user, 'listRoutines', async (trx, { userId }) => {
    const routines = await trx
      .selectFrom('routines')
      .select(ROUTINE_COLUMNS)
      .where('user_id', '=', userId)
      .orderBy('created_at')
      .execute()
    return ok({
      active: routines.filter((r) => !r.archived_at),
      archived: routines
        .filter((r) => r.archived_at)
        .sort((a, b) => b.archived_at!.localeCompare(a.archived_at!)),
    })
  })
}

async function selectExercises(trx: UserTransaction): Promise<ExerciseWithClass[]> {
  const classes = await trx.selectFrom('exercise_classes').selectAll().orderBy('name').execute()
  const exercises = await trx.selectFrom('exercises').selectAll().execute()
  exercises.sort((a, b) => a.variant.localeCompare(b.variant))
  return classes.flatMap((cls) =>
    exercises.filter((e) => e.class_id === cls.id).map((e) => ({ ...e, exercise_classes: cls })),
  )
}

/** The variants the routine form offers, ordered by class name. */
export function listExerciseOptions(
  user: SessionUser | null,
): Promise<Result<ExerciseWithClass[]>> {
  return asUser(user, 'listExerciseOptions', async (trx) => ok(await selectExercises(trx)))
}

/** A routine and its current per-set rows, in display order. */
export function getRoutine(
  user: SessionUser | null,
  routineId: unknown,
): Promise<Result<{ routine: Routine; rows: RoutineExerciseWithExercise[] }>> {
  return asUser(user, 'getRoutine', async (trx, { userId }) => {
    const parsed = id.safeParse(routineId)
    if (!parsed.success) return fail('invalid')

    const routine = await trx
      .selectFrom('routines')
      .select(ROUTINE_COLUMNS)
      .where('id', '=', parsed.data)
      .where('user_id', '=', userId)
      .executeTakeFirst()
    if (!routine) return fail('not_found')

    const rows = await trx
      .selectFrom('routine_exercises')
      .selectAll()
      .where('routine_id', '=', routine.id)
      .where('deleted_at', 'is', null)
      .where('set_number', 'is not', null)
      .orderBy('display_order')
      .orderBy('set_number')
      .orderBy('superset_position')
      .execute()
    const exercises = new Map((await selectExercises(trx)).map((e) => [e.id, e]))

    return ok({
      routine,
      rows: rows.map((row) => ({ ...row, exercises: exercises.get(row.exercise_id)! })),
    })
  })
}

/**
 * Creates or edits a routine from the whole draft, in one transaction. What was added,
 * changed or removed is worked out from what is stored. Ids come from the client, so
 * sending a draft again changes nothing.
 */
export function saveRoutine(user: SessionUser | null, input: unknown): Promise<Result> {
  return asUser(user, 'saveRoutine', async (trx, { userId, isAdmin }) => {
    const parsed = draft.safeParse(input)
    if (!parsed.success) return fail('invalid')
    const data = parsed.data
    const { routineId } = data

    // Until the end of the transaction: a retry that overtakes its first attempt waits.
    await sql`select pg_advisory_xact_lock(hashtext(${routineId}))`.execute(trx)

    const owned = await trx
      .selectFrom('routines')
      .select('id')
      .where('id', '=', routineId)
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst()
    if (!owned && !data.isNew) return fail('not_found')

    // Everything is checked before the first write.
    const sides = data.blocks.flatMap((b) => [b, ...(b.secondary ? [b.secondary] : [])])
    const newClasses = data.newClasses.filter((c) => sides.some((s) => s.classId === c.id))
    if (newClasses.length > 0 && !isAdmin) return fail('forbidden')

    const pairs = data.blocks.flatMap((b) =>
      b.sets.flatMap((s) => [
        { exerciseId: s.exerciseId, classId: b.classId },
        ...(b.secondary
          ? [{ exerciseId: s.secondaryExerciseId!, classId: b.secondary.classId }]
          : []),
      ]),
    )
    const known = pairs.length
      ? await trx
          .selectFrom('exercises')
          .select(['id', 'class_id'])
          .where('id', 'in', [...new Set(pairs.map((p) => p.exerciseId))])
          .execute()
      : []
    const classOf = new Map(known.map((e) => [e.id, e.class_id]))
    for (const c of newClasses) {
      if (!classOf.has(c.variant.id)) classOf.set(c.variant.id, c.id)
    }
    for (const { exerciseId, classId } of pairs) {
      if (!classOf.has(exerciseId)) return fail('not_found')
      if (classOf.get(exerciseId) !== classId) return fail('invalid')
    }

    const values = {
      name: data.name,
      is_circuit: data.isCircuit,
      inter_exercise_rest_seconds: data.interExerciseRestSeconds,
      round_rest_seconds: data.roundRestSeconds,
      circuit_rest_seconds: data.circuitRestSeconds,
    }
    if (owned) {
      await trx
        .updateTable('routines')
        .set(values)
        .where('id', '=', routineId)
        .where('user_id', '=', userId)
        .execute()
    } else {
      const inserted = await trx
        .insertInto('routines')
        .values({ ...values, id: routineId, user_id: userId })
        .onConflict((oc) => oc.column('id').doNothing())
        .returning('id')
        .executeTakeFirst()
      // Someone else's id. Nothing was written.
      if (!inserted) return fail('not_found')
    }

    // A new class can already be there: a retry, or a class of that name with no variant
    // (which the picker doesn't list). Then the draft's ids are swapped for the stored ones.
    const classIds = new Map<string, string>()
    const exerciseIds = new Map<string, string>()
    for (const c of newClasses) {
      const cls =
        (await trx
          .selectFrom('exercise_classes')
          .select('id')
          .where((eb) =>
            eb.or([eb('id', '=', c.id), eb(sql`lower(name)`, '=', c.name.toLowerCase())]),
          )
          .executeTakeFirst()) ??
        (await trx
          .insertInto('exercise_classes')
          .values({ id: c.id, name: c.name })
          .returning('id')
          .executeTakeFirstOrThrow())
      const exercise =
        (await trx
          .selectFrom('exercises')
          .select('id')
          .where('class_id', '=', cls.id)
          .where('variant', '=', c.variant.name)
          .executeTakeFirst()) ??
        (await trx
          .insertInto('exercises')
          .values({ id: c.variant.id, class_id: cls.id, variant: c.variant.name })
          .returning('id')
          .executeTakeFirstOrThrow())
      classIds.set(c.id, cls.id)
      exerciseIds.set(c.variant.id, exercise.id)
    }

    const rows = data.blocks.flatMap((b, displayOrder) =>
      b.sets.flatMap((s, index) => {
        const row = (rowId: string, exerciseId: string, of: Side, position: number) => ({
          id: rowId,
          routine_id: routineId,
          exercise_id: exerciseIds.get(exerciseId) ?? exerciseId,
          exercise_class_id: classIds.get(of.classId) ?? of.classId,
          block_id: b.blockId,
          set_number: index + 1,
          superset_position: position,
          sets: b.sets.length,
          target_reps: of.targetReps,
          target_seconds: of.targetSeconds,
          rest_seconds: b.restSeconds,
          display_order: displayOrder,
          deleted_at: null,
        })
        return [
          row(s.id, s.exerciseId, b, 0),
          ...(b.secondary ? [row(s.secondaryId!, s.secondaryExerciseId!, b.secondary, 1)] : []),
        ]
      }),
    )

    const stored = await trx
      .selectFrom('routine_exercises')
      .selectAll()
      .where('routine_id', '=', routineId)
      .execute()
    const storedById = new Map(stored.map((r) => [r.id, r]))
    const kept = new Set(rows.map((r) => r.id))
    // Rows without a set number predate per-set rows: the form never shows them.
    const removed = stored.filter((r) => !r.deleted_at && r.set_number !== null && !kept.has(r.id))

    if (removed.length > 0) {
      await trx
        .updateTable('routine_exercises')
        .set({ deleted_at: new Date().toISOString() })
        .where('routine_id', '=', routineId)
        .where('id', 'in', removed.map((r) => r.id))
        .execute()
    }
    for (const row of rows) {
      const before = storedById.get(row.id)
      if (!before) continue
      if (Object.entries(row).every(([key, value]) => before[key as keyof typeof row] === value)) {
        continue
      }
      await trx
        .updateTable('routine_exercises')
        .set(row)
        .where('id', '=', row.id)
        .where('routine_id', '=', routineId)
        .execute()
    }
    // An id that belongs to another routine fails here on the primary key: conflict.
    const added = rows.filter((r) => !storedById.has(r.id))
    if (added.length > 0) await trx.insertInto('routine_exercises').values(added).execute()

    if (data.isNew && data.targetSessions) {
      const period = await trx
        .selectFrom('routine_periods')
        .select(['id', 'completed_at'])
        .where('routine_id', '=', routineId)
        .where('user_id', '=', userId)
        .executeTakeFirst()
      if (!period) {
        await trx
          .insertInto('routine_periods')
          .values({ routine_id: routineId, user_id: userId, target_sessions: data.targetSessions })
          .execute()
      } else if (!period.completed_at) {
        await trx
          .updateTable('routine_periods')
          .set({ target_sessions: data.targetSessions })
          .where('id', '=', period.id)
          .where('user_id', '=', userId)
          .execute()
      }
    }

    return ok(null)
  })
}

/** Archives or restores. Archiving twice keeps the first date. */
export function setRoutineArchived(
  user: SessionUser | null,
  routineId: unknown,
  archived: unknown,
): Promise<Result> {
  return asUser(user, 'setRoutineArchived', async (trx, { userId }) => {
    const parsed = z.tuple([id, z.boolean()]).safeParse([routineId, archived])
    if (!parsed.success) return fail('invalid')
    const [target, value] = parsed.data

    const updated = await trx
      .updateTable('routines')
      .set({
        archived_at: value
          ? sql<string>`coalesce(archived_at, ${new Date().toISOString()}::timestamptz)`
          : null,
      })
      .where('id', '=', target)
      .where('user_id', '=', userId)
      .returning('id')
      .executeTakeFirst()
    return updated ? ok(null) : fail('not_found')
  })
}
