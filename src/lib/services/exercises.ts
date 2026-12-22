import 'server-only'
import { z } from 'zod'
import type { UserTransaction } from '@/lib/db'
import { fail, ok, type Result } from '@/lib/result'
import type { SessionUser } from '@/lib/session'
import type { ExerciseClassWithVariants } from '@/lib/types'
import { asUser } from './run'

// Writes check isAdmin here: until cutover the app connects as the table owner,
// which row level security does not restrict.

export type Variant = { id: string; variant: string }

const name = z.string().trim().min(1).max(100)
const id = z.guid()
const newClass = z.object({ name, isTimed: z.boolean(), variant: name })
const newVariant = z.object({ classId: id, variant: name })

export type NewClass = z.infer<typeof newClass>
export type NewVariant = z.infer<typeof newVariant>

function asAdmin<S extends z.ZodType, T>(
  user: SessionUser | null,
  operation: string,
  schema: S,
  input: unknown,
  fn: (trx: UserTransaction, data: z.output<S>) => Promise<Result<T>>,
) {
  return asUser(user, operation, async (trx, { isAdmin }) => {
    if (!isAdmin) return fail('forbidden')
    const parsed = schema.safeParse(input)
    return parsed.success ? fn(trx, parsed.data) : fail('invalid')
  })
}

export function listLibrary(user: SessionUser | null): Promise<Result<ExerciseClassWithVariants[]>> {
  return asUser(user, 'listLibrary', async (trx) => {
    const classes = await trx
      .selectFrom('exercise_classes')
      .select(['id', 'name', 'is_timed'])
      .orderBy('name')
      .execute()
    const exercises = await trx.selectFrom('exercises').select(['id', 'class_id', 'variant']).execute()
    exercises.sort((a, b) => a.variant.localeCompare(b.variant))

    return ok(
      classes.map((cls) => ({
        ...cls,
        exercises: exercises
          .filter((e) => e.class_id === cls.id)
          .map(({ id, variant }) => ({ id, variant })),
      })),
    )
  })
}

/** Creates a class and its first variant together. */
export function createClass(
  user: SessionUser | null,
  input: unknown,
): Promise<Result<ExerciseClassWithVariants>> {
  return asAdmin(user, 'createClass', newClass, input, async (trx, data) => {
    const cls = await trx
      .insertInto('exercise_classes')
      .values({ name: data.name, is_timed: data.isTimed })
      .returning(['id', 'name', 'is_timed'])
      .executeTakeFirstOrThrow()
    const exercise = await trx
      .insertInto('exercises')
      .values({ class_id: cls.id, variant: data.variant })
      .returning(['id', 'variant'])
      .executeTakeFirstOrThrow()
    return ok({ ...cls, exercises: [exercise] })
  })
}

export function createVariant(user: SessionUser | null, input: unknown): Promise<Result<Variant>> {
  return asAdmin(user, 'createVariant', newVariant, input, async (trx, data) => {
    const cls = await trx
      .selectFrom('exercise_classes')
      .select('id')
      .where('id', '=', data.classId)
      .executeTakeFirst()
    if (!cls) return fail('not_found')

    return ok(
      await trx
        .insertInto('exercises')
        .values({ class_id: data.classId, variant: data.variant })
        .returning(['id', 'variant'])
        .executeTakeFirstOrThrow(),
    )
  })
}

// An exercise a routine ever used (soft-deleted rows too) is never deleted: history needs
// its name. The check below can't see other users' rows under row level security; there the
// ON DELETE RESTRICT constraint fires, which asUser also reports as a conflict.

/** Deletes a class and its variants, unless a routine uses any of them. */
export function deleteClass(user: SessionUser | null, classId: unknown): Promise<Result> {
  return asAdmin(user, 'deleteClass', id, classId, async (trx, classId) => {
    const exercises = await trx
      .selectFrom('exercises')
      .select('id')
      .where('class_id', '=', classId)
      .forUpdate()
      .execute()
    const used = await trx
      .selectFrom('routine_exercises')
      .select('id')
      .where((eb) =>
        eb.or([
          eb('exercise_class_id', '=', classId),
          ...exercises.map((e) => eb('exercise_id', '=', e.id)),
        ]),
      )
      .limit(1)
      .executeTakeFirst()
    if (used) return fail('conflict')

    const deleted = await trx
      .deleteFrom('exercise_classes')
      .where('id', '=', classId)
      .returning('id')
      .executeTakeFirst()
    return deleted ? ok(null) : fail('not_found')
  })
}

export function deleteVariant(user: SessionUser | null, exerciseId: unknown): Promise<Result> {
  return asAdmin(user, 'deleteVariant', id, exerciseId, async (trx, exerciseId) => {
    await trx.selectFrom('exercises').select('id').where('id', '=', exerciseId).forUpdate().execute()
    const used = await trx
      .selectFrom('routine_exercises')
      .select('id')
      .where('exercise_id', '=', exerciseId)
      .limit(1)
      .executeTakeFirst()
    if (used) return fail('conflict')

    const deleted = await trx
      .deleteFrom('exercises')
      .where('id', '=', exerciseId)
      .returning('id')
      .executeTakeFirst()
    return deleted ? ok(null) : fail('not_found')
  })
}
