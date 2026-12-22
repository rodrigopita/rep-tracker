// @vitest-environment node
import { sql, type Kysely } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pgTypes } from './client'
import { createTestDb, type TestDb } from './test-db'
import type { DB } from './types'

let test: TestDb
let db: Kysely<DB>
let user: string
let otherUser: string

beforeAll(async () => {
  test = await createTestDb()
  db = test.db
  user = await test.createUser()
  otherUser = await test.createUser()
  // These tests are about the schema, not the policies: run them as the owner.
  await sql`set role none`.execute(db)
})

afterAll(() => test.destroy())

/** One row in each table, linked to each other. */
async function seed(name: string) {
  const klass = await db
    .insertInto('exercise_classes')
    .values({ name })
    .returning('id')
    .executeTakeFirstOrThrow()
  const exercise = await db
    .insertInto('exercises')
    .values({ class_id: klass.id, variant: 'standard' })
    .returning('id')
    .executeTakeFirstOrThrow()
  const routine = await db
    .insertInto('routines')
    .values({ name, user_id: user })
    .returning('id')
    .executeTakeFirstOrThrow()
  const routineExercise = await db
    .insertInto('routine_exercises')
    .values({ routine_id: routine.id, exercise_id: exercise.id })
    .returning('id')
    .executeTakeFirstOrThrow()
  await db
    .insertInto('routine_periods')
    .values({ routine_id: routine.id, user_id: user, target_sessions: 3 })
    .execute()
  const session = await db
    .insertInto('workout_sessions')
    .values({ routine_id: routine.id, user_id: user, date: '2026-03-01' })
    .returning('id')
    .executeTakeFirstOrThrow()
  const set = await db
    .insertInto('workout_sets')
    .values({
      session_id: session.id,
      routine_exercise_id: routineExercise.id,
      set_number: 1,
      target_reps: 10,
      weight_kg: 12.5,
    })
    .returning('id')
    .executeTakeFirstOrThrow()

  return { klass, exercise, routine, routineExercise, session, set }
}

const count = async (table: keyof DB, id: string) =>
  (await db.selectFrom(table).select('id').where('id', '=', id).execute()).length

describe('migrated schema', () => {
  it('has exactly these tables', async () => {
    const tables = await db.introspection.getTables()

    expect(tables.map((table) => table.name).sort()).toEqual([
      'app_users',
      'exercise_classes',
      'exercises',
      'routine_exercises',
      'routine_periods',
      'routines',
      'user_achievements',
      'workout_sessions',
      'workout_sets',
    ])
  })

  it('deletes everything under a routine with it', async () => {
    const rows = await seed('cascade')

    await db.deleteFrom('routines').where('id', '=', rows.routine.id).execute()

    expect(await count('routine_exercises', rows.routineExercise.id)).toBe(0)
    expect(await count('workout_sessions', rows.session.id)).toBe(0)
    expect(await count('workout_sets', rows.set.id)).toBe(0)
    const periods = await db
      .selectFrom('routine_periods')
      .where('routine_id', '=', rows.routine.id)
      .selectAll()
      .execute()
    expect(periods).toEqual([])
  })

  it('deletes exercises with their class', async () => {
    const rows = await seed('class cascade')

    await db.deleteFrom('routines').where('id', '=', rows.routine.id).execute()
    await db.deleteFrom('exercise_classes').where('id', '=', rows.klass.id).execute()

    expect(await count('exercises', rows.exercise.id)).toBe(0)
  })

  it('refuses to delete an exercise or class that a routine uses', async () => {
    const rows = await seed('restrict')
    const constraint = 'routine_exercises_exercise_id_fkey'

    await expect(db.deleteFrom('exercises').where('id', '=', rows.exercise.id).execute())
      .rejects.toThrow(constraint)
    await expect(db.deleteFrom('exercise_classes').where('id', '=', rows.klass.id).execute())
      .rejects.toThrow(constraint)
    expect(await count('routine_exercises', rows.routineExercise.id)).toBe(1)
  })

  it('keeps a workout set when its routine exercise is deleted', async () => {
    const rows = await seed('set null')

    await db.deleteFrom('routine_exercises').where('id', '=', rows.routineExercise.id).execute()

    const set = await db
      .selectFrom('workout_sets')
      .select('routine_exercise_id')
      .where('id', '=', rows.set.id)
      .executeTakeFirstOrThrow()
    expect(set.routine_exercise_id).toBeNull()
  })

  it('deletes everything a user owns with the user', async () => {
    const rows = await seed('leaving')

    await db.deleteFrom('app_users').where('id', '=', user).execute()

    expect(await count('routines', rows.routine.id)).toBe(0)
    expect(await count('workout_sessions', rows.session.id)).toBe(0)
    user = (
      await db
        .insertInto('app_users')
        .values({ email: 'back@example.com', display_name: 'Back' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id
  })

  it('awards an achievement once per user', async () => {
    const award = (user_id: string) =>
      db
        .insertInto('user_achievements')
        .values({ user_id, achievement_key: 'first', achievement_id: 'first' })
        .execute()

    await award(user)
    await award(otherUser)

    await expect(award(user)).rejects.toThrow('user_achievements_user_id_achievement_id_key')
  })
})

describe('runtime types', () => {
  it('returns dates and timestamps as strings and numerics as numbers', async () => {
    const rows = await seed('types')

    const row = await db
      .selectFrom('workout_sets')
      .innerJoin('workout_sessions', 'workout_sessions.id', 'workout_sets.session_id')
      .select(['date', 'weight_kg', 'created_at'])
      .where('workout_sets.id', '=', rows.set.id)
      .executeTakeFirstOrThrow()

    expect(row.date).toBe('2026-03-01')
    expect(row.weight_kg).toBe(12.5)
    expect(row.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    expect((await sql<{ n: string }>`select count(*) as n from routines`.execute(db)).rows[0].n)
      .toBeTypeOf('string')
  })

  it('parses the same way on node-postgres', () => {
    expect(pgTypes.getTypeParser(1082, 'text')('2026-03-01')).toBe('2026-03-01')
    expect(pgTypes.getTypeParser(1700, 'text')('12.5')).toBe(12.5)
    expect(pgTypes.getTypeParser(20, 'text')('7')).toBe('7')
    expect(pgTypes.getTypeParser(1184, 'text')('2026-03-01 10:00:00.5-03')).toBe(
      '2026-03-01T13:00:00.500Z',
    )
  })
})
