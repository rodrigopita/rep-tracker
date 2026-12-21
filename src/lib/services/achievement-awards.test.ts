// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setDbForTesting, sql } from '@/lib/db'
import { createTestDb, type TestDb } from '@/lib/db/test-db'
import type { SessionUser } from '@/lib/session'
import { checkAndUnlockAchievements } from './achievement-awards'

// The app connects as the owner until cutover and as rep_app after it: both must hold.
describe.each(['owner', 'rep_app'] as const)('achievement awards as %s', (role) => {
  let t: TestDb
  let classId: string
  let exerciseId: string
  let classes = 0

  beforeAll(async () => {
    t = await createTestDb()
    await t.asOwner(async (trx) => {
      const cls = await trx
        .insertInto('exercise_classes')
        .values({ name: 'Flexão' })
        .returning('id')
        .executeTakeFirstOrThrow()
      classId = cls.id
      const exercise = await trx
        .insertInto('exercises')
        .values({ class_id: classId, variant: 'Livre' })
        .returning('id')
        .executeTakeFirstOrThrow()
      exerciseId = exercise.id
    })
    if (role === 'owner') await sql`reset role`.execute(t.db)
    setDbForTesting(t.db)
  })

  afterAll(async () => {
    setDbForTesting(null)
    await t.destroy()
  })

  async function athlete(): Promise<SessionUser> {
    const userId = await t.createUser()
    return { userId, email: 'a@example.com', displayName: 'A', isAdmin: false }
  }

  /** One session every other day (no streak), each with `sets` completed weighted sets. */
  const train = (user: SessionUser, sessions: number, sets: number) =>
    t.asOwner(async (trx) => {
      const routine = await trx
        .insertInto('routines')
        .values({ name: `R${++classes}`, user_id: user.userId })
        .returning('id')
        .executeTakeFirstOrThrow()
      const link = await trx
        .insertInto('routine_exercises')
        .values({ routine_id: routine.id, exercise_id: exerciseId })
        .returning('id')
        .executeTakeFirstOrThrow()
      await sql`
        with s as (
          insert into workout_sessions (routine_id, user_id, date, completed_at)
          select ${routine.id}, ${user.userId}, date '2020-01-01' + 2 * n, now()
          from generate_series(1, ${sql.lit(sessions)}) n
          returning id
        )
        insert into workout_sets
          (session_id, routine_exercise_id, set_number, target_reps, completed, weight_kg)
        select s.id, ${link.id}, n, 10, true, 5
        from s, generate_series(1, ${sql.lit(sets)}) n
      `.execute(trx)
    })

  const awardedTo = (user: SessionUser) =>
    t.asOwner((trx) =>
      trx
        .selectFrom('user_achievements')
        .select('achievement_id')
        .where('user_id', '=', user.userId)
        .orderBy('achievement_id')
        .execute(),
    ).then((rows) => rows.map((r) => r.achievement_id))

  it('counts a history of more than 1,000 sets in full', async () => {
    const user = await athlete()
    await train(user, 500, 3)

    expect(await checkAndUnlockAchievements(user)).toEqual({
      ok: true,
      data: [
        {
          achievement_key: 'exercise_sessions_500',
          achievement_id: `exercise_sessions_500:${classId}`,
          metadata: { class_id: classId, class_name: 'Flexão', count: '500' },
        },
        { achievement_key: 'weight_logged_10', achievement_id: 'weight_logged_10', metadata: { count: '1500' } },
      ],
    })
    expect(await checkAndUnlockAchievements(user)).toEqual({ ok: true, data: [] })
  })

  it('awards from the streak and a finished period, to their owner only', async () => {
    const user = await athlete()
    const other = await athlete()
    await t.asOwner(async (trx) => {
      const routine = await trx
        .insertInto('routines')
        .values({ name: 'S', user_id: user.userId })
        .returning('id')
        .executeTakeFirstOrThrow()
      await trx
        .insertInto('workout_sessions')
        .values(
          [1, 2, 3, 4, 5].map((day) => ({
            routine_id: routine.id,
            user_id: user.userId,
            date: `2026-03-0${day}`,
            completed_at: `2026-03-0${day}T12:00:00Z`,
          })),
        )
        .execute()
      await trx
        .insertInto('routine_periods')
        .values({
          routine_id: routine.id,
          user_id: user.userId,
          target_sessions: 5,
          completed_at: '2026-03-05T12:00:00Z',
        })
        .execute()
    })

    expect(await checkAndUnlockAchievements(other)).toEqual({ ok: true, data: [] })
    const result = await checkAndUnlockAchievements(user)
    expect(result.ok && result.data.map((a) => a.achievement_id)).toEqual(['first_period_completed', 'streak_5'])
    expect(await awardedTo(user)).toEqual(['first_period_completed', 'streak_5'])
    expect(await awardedTo(other)).toEqual([])
  })

  it('never duplicates or fails when two calls run at once', async () => {
    const user = await athlete()
    await train(user, 1, 10)

    const results = await Promise.all([checkAndUnlockAchievements(user), checkAndUnlockAchievements(user)])
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results.flatMap((r) => (r.ok ? r.data : []))).toHaveLength(1)
    expect(await awardedTo(user)).toEqual(['weight_logged_10'])
  })

  it('picks up on the next check what a failed one missed', async () => {
    const user = await athlete()
    await train(user, 1, 10)
    await t.asOwner(async (trx) => {
      await sql`create function refuse() returns trigger language plpgsql
        as 'begin raise exception ''down''; end'`.execute(trx)
      await sql`create trigger refuse before insert on user_achievements
        for each row execute function refuse()`.execute(trx)
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await checkAndUnlockAchievements(user)).toEqual({ ok: false, code: 'unavailable' })
    expect(await awardedTo(user)).toEqual([])

    await t.asOwner((trx) => sql`drop trigger refuse on user_achievements`.execute(trx))
    log.mockRestore()
    const next = await checkAndUnlockAchievements(user)
    expect(next.ok && next.data.map((a) => a.achievement_id)).toEqual(['weight_logged_10'])
  })

  it('refuses a signed-out caller', async () => {
    expect(await checkAndUnlockAchievements(null)).toEqual({ ok: false, code: 'unauthenticated' })
  })
})
