// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setDbForTesting, sql } from '@/lib/db'
import { createTestDb, type TestDb } from '@/lib/db/test-db'
import { sessionsPerClass } from '@/lib/domain/achievements'
import { mostTrainedExerciseId, periodCompletedCount, topClasses } from '@/lib/domain/stats'
import type { SessionUser } from '@/lib/session'
import { readAchievements } from './achievements'
import { readCalendar } from './calendar'
import { readDashboard } from './dashboard'
import { readHome } from './home'
import { readTables } from './tables'

const at = (day: number, minute = 0) =>
  new Date(Date.UTC(2026, 0, day, 12, minute)).toISOString()

/**
 * A user with an active routine (a bi-set, a timed exercise, a legacy row without
 * block_id), an archived routine, an unfinished session and a set whose routine
 * exercise is gone.
 */
async function seedHistory(t: TestDb, userId: string, tag: string) {
  return t.asOwner(async (trx) => {
    const one = <T>(rows: T[]) => rows[0]
    const newClass = async (name: string, is_timed = false) => {
      const cls = one(await trx.insertInto('exercise_classes').values({ name, is_timed }).returning('id').execute())
      const ex = one(
        await trx.insertInto('exercises').values({ class_id: cls.id, variant: 'Livre' }).returning('id').execute(),
      )
      return { classId: cls.id, exerciseId: ex.id }
    }
    const push = await newClass(`Flexão ${tag}`)
    const row = await newClass(`Remada ${tag}`)
    const plank = await newClass(`Prancha ${tag}`, true)

    const newRoutine = async (name: string, created: number, archived_at: string | null = null) =>
      one(
        await trx
          .insertInto('routines')
          .values({ name, user_id: userId, created_at: at(created), archived_at })
          .returning('id')
          .execute(),
      ).id
    const active = await newRoutine('Ativa', 1)
    const archived = await newRoutine('Antiga', 2, at(9))

    const newRe = async (
      routine_id: string,
      exercise_id: string,
      display_order: number,
      block_id: string | null,
      superset_position = 0,
    ) =>
      one(
        await trx
          .insertInto('routine_exercises')
          .values({ routine_id, exercise_id, display_order, block_id, superset_position, set_number: 1 })
          .returning('id')
          .execute(),
      ).id
    const block = crypto.randomUUID()
    const main = await newRe(active, push.exerciseId, 0, block)
    const paired = await newRe(active, row.exerciseId, 0, block, 1)
    const timed = await newRe(active, plank.exerciseId, 1, crypto.randomUUID())
    const legacy = await newRe(archived, row.exerciseId, 0, null)

    const newSession = async (routine_id: string, day: number, completed = true) =>
      one(
        await trx
          .insertInto('workout_sessions')
          .values({
            routine_id,
            user_id: userId,
            date: at(day).slice(0, 10),
            created_at: at(day),
            completed_at: completed ? at(day, 30) : null,
          })
          .returning('id')
          .execute(),
      ).id
    const old = await newSession(archived, 3)
    const first = await newSession(active, 5)
    const second = await newSession(active, 7)
    const open = await newSession(active, 8, false)

    const newSet = (
      session_id: string,
      routine_exercise_id: string | null,
      day: number,
      minute: number,
      set_number = 1,
      completed = true,
    ) =>
      trx
        .insertInto('workout_sets')
        .values({
          session_id,
          routine_exercise_id,
          set_number,
          target_reps: 10,
          actual_reps: completed ? 10 : null,
          completed,
          started_at: completed ? at(day, minute) : null,
          completed_at: completed ? at(day, minute + 1) : null,
        })
        .execute()

    await newSet(old, legacy, 3, 0)
    // Inserted out of order on purpose.
    await newSet(first, main, 5, 4, 2)
    await newSet(first, main, 5, 0, 1)
    await newSet(first, paired, 5, 2)
    await newSet(first, timed, 5, 6)
    await newSet(first, null, 5, 8, 9)
    await newSet(second, main, 7, 0)
    await newSet(second, timed, 7, 2, 1, false)
    await newSet(open, main, 8, 0)

    const period = { routine_id: active, user_id: userId, target_sessions: 10, started_at: at(6) }
    await trx.insertInto('routine_periods').values(period).execute()
    await trx
      .insertInto('user_achievements')
      .values({ user_id: userId, achievement_key: 'streak_5', achievement_id: 'streak_5' })
      .execute()

    return { push, row, plank, active, archived, first, second, old, open, main }
  })
}

async function setup(role: 'owner' | 'rep_app') {
  const t = await createTestDb()
  const session = async (): Promise<SessionUser> => ({
    userId: await t.createUser(),
    email: 'a@example.com',
    displayName: 'A',
    isAdmin: false,
  })
  const me = await session()
  const other = await session()
  const nobody = await session()
  const mine = await seedHistory(t, me.userId, 'A')
  const theirs = await seedHistory(t, other.userId, 'B')
  if (role === 'owner') await sql`reset role`.execute(t.db)
  setDbForTesting(t.db)
  return { t, me, other, nobody, mine, theirs }
}

function data<T>(result: { ok: true; data: T } | { ok: false; code: string }): T {
  if (!result.ok) throw new Error(result.code)
  return result.data
}

// The app connects as the owner until cutover and as rep_app after it: both must hold.
describe.each(['owner', 'rep_app'] as const)('read services as %s', (role) => {
  let world: Awaited<ReturnType<typeof setup>>

  beforeAll(async () => {
    world = await setup(role)
  })

  afterAll(async () => {
    setDbForTesting(null)
    await world.t.destroy()
  })

  it('reads the home screen: only open routines, the open session and the period count', async () => {
    const { me, mine } = world
    const home = data(await readHome(me))

    expect(home.routines.map((r) => r.id)).toEqual([mine.active])
    expect(home.activeSessions.map((s) => s.id)).toEqual([mine.open])
    expect(home.periods.map((p) => p.routine_id)).toEqual([mine.active])

    const all = data(await readDashboard(me)).sessions
    expect(home.sessionCounts).toEqual({ [mine.active]: periodCompletedCount(all, home.periods[0]) })
    expect(home.sessionCounts[mine.active]).toBe(1)
  })

  it('reads the dashboard history', async () => {
    const { me, mine } = world
    const dashboard = data(await readDashboard(me))

    expect(dashboard.sessions.map((s) => s.id)).toEqual([mine.old, mine.first, mine.second])
    // 9 sets seeded, one of them not completed.
    expect(dashboard.sets).toHaveLength(8)
    expect(dashboard.sets.filter((s) => s.exercise_id === null)).toHaveLength(1)
    expect(mostTrainedExerciseId(dashboard.sets)).toBe(mine.push.exerciseId)
    expect(topClasses(dashboard.sets, dashboard.exercises)).toEqual([
      { class_id: mine.push.classId, count: 4 },
      // Row and plank: the tie goes to the one trained first.
      { class_id: mine.row.classId, count: 2 },
      { class_id: mine.plank.classId, count: 1 },
    ])
    expect(dashboard.period).toMatchObject({ routine_id: mine.active, routine_name: 'Ativa' })
    expect(dashboard.achievements.map((a) => a.user_id)).toEqual([me.userId])
  })

  it('counts sessions per class as sessionsPerClass does', async () => {
    const { me, mine } = world
    const { classes, achievements } = data(await readAchievements(me))
    const { sets, exercises } = data(await readDashboard(me))

    const expected = sessionsPerClass(
      sets.flatMap((s) => {
        const exercise = exercises.find((e) => e.id === s.exercise_id)
        return exercise
          ? [{ session_id: s.session_id, class_id: exercise.class_id, class_name: exercise.class_name }]
          : []
      }),
    )
    for (const cls of classes) expect(cls.sessions, cls.name).toBe(expected.get(cls.id)?.count ?? 0)
    // Every class is listed, including the other user's, with no sessions of mine.
    expect(classes.map((c) => c.name)).toEqual([...classes.map((c) => c.name)].sort())
    expect(classes).toHaveLength(6)
    expect(classes.find((c) => c.id === mine.push.classId)?.sessions).toBe(3)
    expect(achievements).toHaveLength(1)
  })

  it('reads the calendar, newest day first, keeping null links and legacy rows', async () => {
    const { me, mine } = world
    const calendar = data(await readCalendar(me))

    expect(calendar.map((s) => s.id)).toEqual([mine.second, mine.first, mine.old])
    expect(calendar[2].routines.name).toBe('Antiga')
    expect(calendar[2].workout_sets[0].routine_exercises?.block_id).toBeNull()

    const sets = calendar[1].workout_sets
    expect(sets.map((s) => [s.set_number, s.routine_exercises?.superset_position ?? null])).toEqual([
      [1, 0],
      [1, 1],
      [2, 0],
      [1, 0],
      [9, null],
    ])
    expect(sets[3].routine_exercises?.exercises.exercise_classes.is_timed).toBe(true)
    expect(sets[4].routine_exercises).toBeNull()
  })

  it('reads the tables, oldest routine first, including the archived one', async () => {
    const { me, mine } = world
    const tables = data(await readTables(me))

    expect(tables.map((r) => r.id)).toEqual([mine.active, mine.archived])
    expect(tables[1].archived_at).not.toBeNull()
    expect(tables[0].sessions.map((s) => s.id)).toEqual([mine.second, mine.first])
    expect(tables[0].sessions[1].sets).toHaveLength(5)
    expect(tables[0].sessions[1].sets.filter((s) => s.exercise === null)).toHaveLength(1)
  })

  it('gives a second user only their own history, and a new one nothing', async () => {
    const { other, nobody, theirs } = world

    expect(data(await readHome(other)).routines.map((r) => r.id)).toEqual([theirs.active])
    expect(data(await readDashboard(other)).sets).toHaveLength(8)
    expect(data(await readCalendar(other)).map((s) => s.id)).toEqual([theirs.second, theirs.first, theirs.old])
    expect(data(await readTables(other)).map((r) => r.id)).toEqual([theirs.active, theirs.archived])

    expect(data(await readHome(nobody))).toEqual({
      routines: [],
      activeSessions: [],
      periods: [],
      sessionCounts: {},
    })
    expect(data(await readDashboard(nobody))).toMatchObject({
      sessions: [],
      sets: [],
      period: null,
      achievements: [],
    })
    expect(data(await readAchievements(nobody)).classes.every((c) => c.sessions === 0)).toBe(true)
    expect(data(await readCalendar(nobody))).toEqual([])
    expect(data(await readTables(nobody))).toEqual([])
  })

  it('fails, never returning empty data, when signed out or the database fails', async () => {
    const reads = [readHome, readDashboard, readAchievements, readCalendar, readTables]
    for (const read of reads) expect(await read(null)).toEqual({ ok: false, code: 'unauthenticated' })

    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await world.t.asOwner((trx) => sql`alter table workout_sessions rename to gone`.execute(trx))
    // Achievements reads sessions too.
    for (const read of reads) expect(await read(world.me)).toEqual({ ok: false, code: 'unavailable' })
    await world.t.asOwner((trx) => sql`alter table gone rename to workout_sessions`.execute(trx))
    log.mockRestore()
  })
})

describe('more than 1,000 sets', () => {
  let world: Awaited<ReturnType<typeof setup>>
  const EXTRA = 3000

  beforeAll(async () => {
    world = await setup('owner')
    const { t, me, mine } = world
    // 250 sessions of 12 sets each on the bi-set's main exercise.
    await t.asOwner((trx) =>
      sql`
        with s as (
          insert into workout_sessions (routine_id, user_id, date, created_at, completed_at)
          select ${mine.active}::uuid, ${me.userId}::uuid, date '2025-01-01' + d,
                 timestamptz '2025-01-01 12:00Z' + d * interval '1 day',
                 timestamptz '2025-01-01 13:00Z' + d * interval '1 day'
          from generate_series(0, 249) d
          returning id, created_at
        )
        insert into workout_sets
          (session_id, routine_exercise_id, set_number, target_reps, actual_reps, weight_kg,
           completed, started_at, completed_at)
        select s.id, ${mine.main}::uuid, n, 10, 10, 12.5, true,
               s.created_at + n * interval '2 minutes',
               s.created_at + n * interval '2 minutes' + interval '40 seconds'
        from s, generate_series(1, 12) n
      `.execute(trx),
    )
  })

  afterAll(async () => {
    setDbForTesting(null)
    await world.t.destroy()
  })

  it('counts every set, on every page', async () => {
    const { me, mine } = world

    const dashboard = data(await readDashboard(me))
    expect(dashboard.sets).toHaveLength(EXTRA + 8)
    expect(dashboard.sessions).toHaveLength(253)
    expect(topClasses(dashboard.sets, dashboard.exercises)[0].count).toBe(EXTRA + 4)

    const { classes } = data(await readAchievements(me))
    expect(classes.find((c) => c.id === mine.push.classId)?.sessions).toBe(253)

    // Calendar and tables hold the finished sessions: 8 seeded sets, all but the open one.
    const calendar = data(await readCalendar(me))
    expect(calendar.flatMap((s) => s.workout_sets)).toHaveLength(EXTRA + 8)
    const tables = data(await readTables(me))
    expect(tables.flatMap((r) => r.sessions.flatMap((s) => s.sets))).toHaveLength(EXTRA + 8)

    const kb = (value: unknown) => Math.round(Buffer.byteLength(JSON.stringify(value)) / 1024)
    console.info(`payload for ${EXTRA + 8} sets: calendar ${kb(calendar)} KB, tables rows ${kb(tables)} KB`)
  })
})
