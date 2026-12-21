// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setDbForTesting, sql } from '@/lib/db'
import { createTestDb, type TestDb } from '@/lib/db/test-db'
import { today } from '@/lib/domain/clock'
import { periodCompletedCount } from '@/lib/domain/stats'
import type { SessionUser } from '@/lib/session'
import { finishSession, getSession, getStartPlan, saveSet, startSession } from './sessions'

const at = (minute: number) => new Date(Date.UTC(2026, 2, 10, 10, minute)).toISOString()
const notFound = { ok: false, code: 'not_found' }

// The app connects as the owner until cutover and as rep_app after it: both must hold.
describe.each(['owner', 'rep_app'] as const)('session service as %s', (role) => {
  let t: TestDb
  let athlete: SessionUser
  let other: SessionUser
  let exerciseId: string

  beforeAll(async () => {
    t = await createTestDb()
    const session = async () => ({
      userId: await t.createUser(),
      email: 'a@example.com',
      displayName: 'A',
      isAdmin: false,
    })
    athlete = await session()
    other = await session()
    exerciseId = await t.asOwner(async (trx) => {
      const cls = await trx
        .insertInto('exercise_classes')
        .values({ name: 'Flexão' })
        .returning('id')
        .executeTakeFirstOrThrow()
      const exercise = await trx
        .insertInto('exercises')
        .values({ class_id: cls.id, variant: 'Livre' })
        .returning('id')
        .executeTakeFirstOrThrow()
      return exercise.id
    })
    if (role === 'owner') await sql`reset role`.execute(t.db)
    setDbForTesting(t.db)
  })

  afterAll(async () => {
    setDbForTesting(null)
    await t.destroy()
  })

  /** A routine with two sets, plus a removed one and a legacy block row that don't count. */
  const newRoutine = (user = athlete) =>
    t.asOwner(async (trx) => {
      const { id } = await trx
        .insertInto('routines')
        .values({ name: 'R', user_id: user.userId })
        .returning('id')
        .executeTakeFirstOrThrow()
      const row = (set_number: number | null, deleted = false) => ({
        routine_id: id,
        exercise_id: exerciseId,
        set_number,
        target_reps: 10 + (set_number ?? 0),
        deleted_at: deleted ? at(0) : null,
      })
      const rows = await trx
        .insertInto('routine_exercises')
        .values([row(1), row(2), row(3, true), row(null)])
        .returning('id')
        .execute()
      return { id, rowIds: [rows[0].id, rows[1].id] }
    })

  type Routine = Awaited<ReturnType<typeof newRoutine>>

  const startInput = (routine: Routine) => ({
    sessionId: randomUUID(),
    routineId: routine.id,
    date: today(),
    sets: routine.rowIds.map((routineExerciseId) => ({ id: randomUUID(), routineExerciseId })),
  })

  async function mustSave(input: Parameters<typeof saveSet>[1]) {
    const result = await saveSet(athlete, input)
    if (!result.ok) throw new Error(result.code)
  }

  async function started(routine?: Routine) {
    const input = startInput(routine ?? (await newRoutine()))
    const result = await startSession(athlete, input)
    if (!result.ok) throw new Error(result.code)
    return input
  }

  const count = (table: 'workout_sessions' | 'workout_sets', id: string) =>
    t.asOwner(async (trx) => {
      const row = await trx
        .selectFrom(table)
        .select((eb) => eb.fn.countAll().as('n'))
        .where(table === 'workout_sets' ? 'session_id' : ('id' as never), '=', id)
        .executeTakeFirstOrThrow()
      return Number(row.n)
    })

  const storedSet = (id: string) =>
    t.asOwner((trx) => trx.selectFrom('workout_sets').selectAll().where('id', '=', id).executeTakeFirstOrThrow())

  const addPeriod = (routine: Routine, target: number) =>
    t.asOwner((trx) =>
      trx
        .insertInto('routine_periods')
        .values({ routine_id: routine.id, user_id: athlete.userId, target_sessions: target, started_at: at(0) })
        .returning('id')
        .executeTakeFirstOrThrow(),
    )

  const period = (id: string) =>
    t.asOwner((trx) => trx.selectFrom('routine_periods').selectAll().where('id', '=', id).executeTakeFirstOrThrow())

  /** Runs `fn` while `table` rejects writes. */
  async function breaking(table: string, fn: () => Promise<void>) {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await t.asOwner(async (trx) => {
      await sql`create or replace function public.boom() returns trigger language plpgsql
        as $$ begin raise exception 'boom'; end $$`.execute(trx)
      await sql`create trigger boom before insert or update on ${sql.table(table)}
        for each row execute function public.boom()`.execute(trx)
    })
    try {
      await fn()
    } finally {
      await t.asOwner((trx) => sql`drop trigger boom on ${sql.table(table)}`.execute(trx))
      log.mockRestore()
    }
  }

  describe('startSession', () => {
    it('creates the session with targets and set numbers from the routine', async () => {
      const routine = await newRoutine()
      expect(await getStartPlan(athlete, routine.id))
        .toEqual({ ok: true, data: { routineExerciseIds: routine.rowIds } })

      const input = startInput(routine)
      // The client cannot set targets or the owner.
      const result = await startSession(athlete, { ...input, userId: other.userId })
      expect(result).toMatchObject({ ok: true, data: { id: input.sessionId, completed_at: null } })

      const loaded = await getSession(athlete, input.sessionId)
      expect(loaded.ok && loaded.data.sets.map((s) => [s.id, s.set_number, s.target_reps])).toEqual([
        [input.sets[0].id, 1, 11],
        [input.sets[1].id, 2, 12],
      ])
      expect(loaded.ok && loaded.data.sets[0].routine_exercises?.exercises.exercise_classes.name).toBe('Flexão')
    })

    it('returns the stored session unchanged when repeated, even after the routine changed', async () => {
      const input = await started()
      const first = await startSession(athlete, input)
      await t.asOwner((trx) =>
        trx.updateTable('routine_exercises').set({ deleted_at: at(1) }).where('id', '=', input.sets[0].routineExerciseId).execute(),
      )
      expect(await startSession(athlete, { ...input, date: '2026-01-01' })).toEqual(first)
      expect(await count('workout_sets', input.sessionId)).toBe(2)
    })

    it('copes with two simultaneous calls', async () => {
      const input = startInput(await newRoutine())
      const [a, b] = await Promise.all([startSession(athlete, input), startSession(athlete, input)])
      expect(a.ok).toBe(true)
      expect(b).toEqual(a)
      expect(await count('workout_sets', input.sessionId)).toBe(2)
    })

    it('leaves nothing behind when the sets fail', async () => {
      const input = startInput(await newRoutine())
      await breaking('workout_sets', async () => {
        expect(await startSession(athlete, input)).toEqual({ ok: false, code: 'unavailable' })
      })
      expect(await count('workout_sessions', input.sessionId)).toBe(0)
    })

    it('reports a changed routine as conflict', async () => {
      const routine = await newRoutine()
      const input = startInput(routine)
      const conflict = { ok: false, code: 'conflict' }
      expect(await startSession(athlete, { ...input, sets: input.sets.slice(1) })).toEqual(conflict)
      expect(
        await startSession(athlete, {
          ...input,
          sets: [...input.sets, { id: randomUUID(), routineExerciseId: randomUUID() }],
        }),
      ).toEqual(conflict)
      expect(await count('workout_sessions', input.sessionId)).toBe(0)
    })

    it("reveals nothing about another user's routine or ids", async () => {
      const mine = await started()
      expect(await startSession(other, startInput(await newRoutine()))).toEqual(notFound)
      expect(await getStartPlan(other, mine.routineId)).toEqual(notFound)
      expect(await getSession(other, mine.sessionId)).toEqual(notFound)

      const theirs = startInput(await newRoutine(other))
      expect(await startSession(other, { ...theirs, sessionId: mine.sessionId })).toEqual(notFound)

      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      const stolen = { ...theirs, sets: [{ ...theirs.sets[0], id: mine.sets[0].id }, theirs.sets[1]] }
      expect(await startSession(other, stolen)).toEqual(notFound)
      log.mockRestore()
      expect(await count('workout_sessions', theirs.sessionId)).toBe(0)
      expect(await count('workout_sets', mine.sessionId)).toBe(2)
    })

    it('rejects bad input and signed-out calls', async () => {
      const input = startInput(await newRoutine())
      const invalid = { ok: false, code: 'invalid' }
      expect(await startSession(athlete, { ...input, date: '2099-01-01' })).toEqual(invalid)
      expect(await startSession(athlete, { ...input, sets: [input.sets[0], input.sets[0]] })).toEqual(invalid)
      expect(await startSession(null, input)).toEqual({ ok: false, code: 'unauthenticated' })
    })
  })

  describe('saveSet', () => {
    const completion = { completedAt: at(2), actualReps: 12, weightKg: 7.5 }

    it('saves a set and can be repeated', async () => {
      const setId = (await started()).sets[0].id
      const input = { setId, startedAt: at(1), completion, restEndedAt: at(3) }
      const first = await saveSet(athlete, input)
      expect(first).toMatchObject({
        ok: true,
        data: {
          started_at: at(1), completed: true, actual_reps: 12, weight_kg: 7.5,
          completed_at: at(2), rest_ended_at: at(3),
        },
      })
      expect(await saveSet(athlete, input)).toEqual(first)
    })

    it('ignores what an older retry says about newer data', async () => {
      const setId = (await started()).sets[0].id
      await mustSave({ setId, startedAt: at(5) })
      await mustSave({ setId, startedAt: at(1) })
      expect((await storedSet(setId)).started_at).toBe(at(5))

      await mustSave({ setId, completion, restEndedAt: at(3) })
      await mustSave({ setId, startedAt: at(9) })
      await mustSave({
        setId,
        completion: { completedAt: at(8), actualReps: 1, weightKg: null },
        restEndedAt: at(9),
      })
      expect(await storedSet(setId)).toMatchObject({
        started_at: at(5), actual_reps: 12, weight_kg: 7.5, completed_at: at(2), rest_ended_at: at(3),
      })
    })

    it('fills a start that arrives after the completion', async () => {
      const setId = (await started()).sets[0].id
      await mustSave({ setId, completion })
      await mustSave({ setId, startedAt: at(1) })
      expect((await storedSet(setId)).started_at).toBe(at(1))
    })

    it('works after the session was finished', async () => {
      const input = await started()
      expect((await finishSession(athlete, { sessionId: input.sessionId, completedAt: at(30) })).ok).toBe(true)
      expect((await saveSet(athlete, { setId: input.sets[1].id, completion })).ok).toBe(true)
    })

    it("does not touch another user's set, and rejects bad input", async () => {
      const setId = (await started()).sets[0].id
      expect(await saveSet(other, { setId, completion })).toEqual(notFound)
      expect((await storedSet(setId)).completed).toBe(false)

      const invalid = { ok: false, code: 'invalid' }
      expect(await saveSet(athlete, { setId })).toEqual(invalid)
      expect(await saveSet(athlete, { setId, startedAt: '2099-01-01T00:00:00Z' })).toEqual(invalid)
      expect(await saveSet(athlete, { setId, completion: { ...completion, weightKg: -1 } })).toEqual(invalid)
    })
  })

  describe('finishSession', () => {
    const finishInput = (sessionId: string, minute = 30) => ({ sessionId, completedAt: at(minute) })

    it('keeps the first completion time when repeated', async () => {
      const { sessionId } = await started()
      expect(await finishSession(athlete, finishInput(sessionId))).toMatchObject({
        ok: true, data: { finishedNow: true, periodCompleted: null, session: { completed_at: at(30) } },
      })
      expect(await finishSession(athlete, finishInput(sessionId, 45))).toMatchObject({
        ok: true, data: { finishedNow: false, session: { completed_at: at(30) } },
      })
    })

    it('completes the period exactly once, when the target is reached', async () => {
      const routine = await newRoutine()
      const { id } = await addPeriod(routine, 2)
      const sessions = [await started(routine), await started(routine), await started(routine)]

      const first = await finishSession(athlete, finishInput(sessions[0].sessionId, 10))
      expect(first.ok && first.data.periodCompleted).toBeNull()
      expect((await period(id)).completed_at).toBeNull()

      const [second, third] = await Promise.all([
        finishSession(athlete, finishInput(sessions[1].sessionId, 20)),
        finishSession(athlete, finishInput(sessions[2].sessionId, 21)),
      ])
      expect(second.ok && second.data.periodCompleted).toEqual({ id, targetSessions: 2 })
      expect(third.ok && third.data.periodCompleted).toBeNull()
      expect((await period(id)).completed_at).toBe(at(20))

      // A retry reports the same thing and moves nothing.
      const retry = await finishSession(athlete, finishInput(sessions[1].sessionId, 50))
      expect(retry.ok && retry.data.periodCompleted).toEqual({ id, targetSessions: 2 })
      expect((await period(id)).completed_at).toBe(at(20))
    })

    it('counts like periodCompletedCount', async () => {
      const routine = await newRoutine()
      const { id } = await addPeriod(routine, 1)
      const { sessionId } = await started(routine)
      // Finished before the period started, so it does not count.
      const early = { sessionId, completedAt: '2026-03-09T10:00:00.000Z' }
      const result = await finishSession(athlete, early)
      expect(result.ok && result.data.periodCompleted).toBeNull()
      const sessions = [{ routine_id: routine.id, completed_at: early.completedAt }]
      expect(periodCompletedCount(sessions, { routine_id: routine.id, started_at: at(0) })).toBe(0)
      expect((await period(id)).completed_at).toBeNull()
    })

    it('changes nothing when completing the period fails', async () => {
      const routine = await newRoutine()
      await addPeriod(routine, 1)
      const { sessionId } = await started(routine)
      await breaking('routine_periods', async () => {
        expect(await finishSession(athlete, finishInput(sessionId))).toEqual({ ok: false, code: 'unavailable' })
      })
      const loaded = await getSession(athlete, sessionId)
      expect(loaded.ok && loaded.data.session.completed_at).toBeNull()
    })

    it("does not finish another user's session", async () => {
      const { sessionId } = await started()
      expect(await finishSession(other, finishInput(sessionId))).toEqual(notFound)
      const loaded = await getSession(athlete, sessionId)
      expect(loaded.ok && loaded.data.session.completed_at).toBeNull()
    })
  })
})
