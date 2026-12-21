// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../db/apply-migrations.mjs'
import { deleteArchivedRoutines, resetTrainingData, runDestructive } from './destructive.mjs'

const ADMIN = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const HOST = 'ep-x.neon.tech'

const TABLES = [
  'exercise_classes',
  'exercises',
  'routines',
  'routine_exercises',
  'routine_periods',
  'workout_sessions',
  'workout_sets',
  'user_achievements',
]

let db

/** For each user: an active and an archived routine, each with a period, a session and a set. */
beforeEach(async () => {
  db = new PGlite()
  await applyMigrations(db)
  await db.exec(`
    insert into exercise_classes (id, name) values (gen_random_uuid(), 'Flexão');
    insert into exercises (class_id, variant) select id, 'Livre' from exercise_classes;
  `)
  for (const user of [ADMIN, OTHER]) {
    await db.query(`insert into app_users (id, email, display_name) values ($1::uuid, $1::text || '@x.dev', 'U')`, [user])
    await db.query(
      `insert into user_achievements (user_id, achievement_key, achievement_id) values ($1, 'streak_5', 'streak_5')`,
      [user],
    )
    for (const [name, archived] of [['Active', null], ['Archived', '2026-01-01']]) {
      await db.query(
        `with r as (
           insert into routines (name, user_id, archived_at) values ($2, $1, $3) returning id
         ), re as (
           insert into routine_exercises (routine_id, exercise_id) select r.id, e.id from r, exercises e returning id
         ), p as (
           insert into routine_periods (routine_id, user_id, target_sessions) select id, $1, 3 from r
         ), s as (
           insert into workout_sessions (routine_id, user_id) select id, $1 from r returning id
         )
         insert into workout_sets (session_id, routine_exercise_id, set_number, target_reps)
         select s.id, re.id, 1, 10 from s, re`,
        [user, name, archived],
      )
    }
  }
})

afterEach(() => db.close())

async function counts() {
  const result = {}
  for (const table of TABLES) {
    result[table] = Number((await db.query(`select count(*) from ${table}`)).rows[0].count)
  }
  return result
}

async function run(operation, answer = HOST, userId = ADMIN) {
  const lines = []
  const deleted = await runDestructive(db, operation, {
    target: { host: HOST, database: 'neondb' },
    userId,
    ask: async () => answer,
    log: (line) => lines.push(line),
  })
  return { deleted, output: lines.join('\n') }
}

describe('db:reset', () => {
  it("deletes only the user's history and keeps routines and the library", async () => {
    const before = await counts()
    const { deleted, output } = await run(resetTrainingData)

    expect(deleted).toBe(true)
    expect(output).toContain(`Host:     ${HOST}\nDatabase: neondb\nUser:     postgres`)
    expect(output).toContain('user_achievements: 1\n  routine_periods: 2\n  workout_sets: 2\n  workout_sessions: 2')
    expect(await counts()).toEqual({
      ...before,
      user_achievements: before.user_achievements - 1,
      routine_periods: before.routine_periods - 2,
      workout_sessions: before.workout_sessions - 2,
      workout_sets: before.workout_sets - 2,
    })
    for (const table of ['user_achievements', 'routine_periods', 'workout_sessions']) {
      const left = await db.query(`select count(*) from ${table} where user_id = $1`, [ADMIN])
      expect(Number(left.rows[0].count)).toBe(0)
    }
  })
})

describe('db:delete-archived', () => {
  it("deletes only the user's archived routines and what hangs from them", async () => {
    const before = await counts()
    const { deleted, output } = await run(deleteArchivedRoutines)

    expect(deleted).toBe(true)
    expect(output).toContain('routines: 1\n  routine_exercises: 1\n  routine_periods: 1\n  workout_sessions: 1\n  workout_sets: 1')
    expect(output).not.toContain('WARNING')
    expect(await counts()).toEqual({
      ...before,
      routines: before.routines - 1,
      routine_exercises: before.routine_exercises - 1,
      routine_periods: before.routine_periods - 1,
      workout_sessions: before.workout_sessions - 1,
      workout_sets: before.workout_sets - 1,
    })
  })

  it("warns about other users' rows and other sessions' sets that the cascade reaches", async () => {
    const archived = `select id from routines where user_id = '${ADMIN}' and archived_at is not null`
    await db.exec(`
      insert into workout_sessions (routine_id, user_id) select id, '${OTHER}' from (${archived}) r;
      insert into workout_sets (session_id, routine_exercise_id, set_number, target_reps)
      select s.id, re.id, 2, 10 from workout_sessions s, routine_exercises re
      where s.user_id = '${ADMIN}' and s.routine_id not in (${archived}) and re.routine_id in (${archived});
    `)
    const { output } = await run(deleteArchivedRoutines, 'no')

    expect(output).toContain('1 of the sessions and periods above belong to OTHER users')
    expect(output).toContain('1 sets of other routines are kept but lose their exercise')
  })
})

describe('guards', () => {
  it.each(['', 'yes', '--yes', 'ep-x'])('deletes nothing when the answer is %j', async (answer) => {
    const before = await counts()
    for (const operation of [resetTrainingData, deleteArchivedRoutines]) {
      expect((await run(operation, answer)).deleted).toBe(false)
    }
    expect(await counts()).toEqual(before)
  })

  it('rolls everything back when a delete fails', async () => {
    const before = await counts()
    await db.exec(`
      create function refuse() returns trigger language plpgsql as 'begin raise exception ''down''; end';
      create trigger refuse before delete on workout_sessions for each row execute function refuse();
    `)
    await expect(run(resetTrainingData)).rejects.toThrow('down')
    expect(await counts()).toEqual(before)
  })

  it('refuses a role that does not own the tables', async () => {
    await db.exec('set role rep_app')
    await expect(run(resetTrainingData)).rejects.toThrow(/no DELETE grant.*owner connection/)
  })

  it('refuses a missing user id', async () => {
    await expect(run(resetTrainingData, HOST, '')).rejects.toThrow(/ADMIN_USER_ID/)
  })
})
