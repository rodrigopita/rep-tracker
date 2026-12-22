// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setDbForTesting, sql } from '@/lib/db'
import { createTestDb, type TestDb } from '@/lib/db/test-db'
import type { SessionUser } from '@/lib/session'
import { today, toBrasiliaDate } from '@/lib/domain/clock'
import {
  getRoutine,
  listExerciseOptions,
  listRoutines,
  saveRoutine,
  setRoutineArchived,
  type RoutineDraft,
} from './routines'

const uuid = () => crypto.randomUUID()
const OK = { ok: true, data: null }
const notFound = { ok: false, code: 'not_found' }

// The app connects as the owner until cutover and as rep_app after it: both must hold.
describe.each(['owner', 'rep_app'] as const)('routine service as %s', (role) => {
  let t: TestDb
  let admin: SessionUser
  let ana: SessionUser
  let bia: SessionUser
  let push: { id: string; a: string; b: string }
  let pull: { id: string; a: string; b: string }

  beforeAll(async () => {
    t = await createTestDb()
    const session = async (isAdmin: boolean) => ({
      userId: await t.createUser({ is_admin: isAdmin }),
      email: 'a@example.com',
      displayName: 'A',
      isAdmin,
    })
    admin = await session(true)
    ana = await session(false)
    bia = await session(false)
    const seedClass = (name: string) =>
      t.asOwner(async (trx) => {
        const cls = { id: uuid(), a: uuid(), b: uuid() }
        await trx.insertInto('exercise_classes').values({ id: cls.id, name }).execute()
        await trx
          .insertInto('exercises')
          .values([
            { id: cls.a, class_id: cls.id, variant: 'A' },
            { id: cls.b, class_id: cls.id, variant: 'B' },
          ])
          .execute()
        return cls
      })
    push = await seedClass('Flexão')
    pull = await seedClass('Remada')
    if (role === 'owner') await sql`reset role`.execute(t.db)
    setDbForTesting(t.db)
  })

  afterAll(async () => {
    setDbForTesting(null)
    await t.destroy()
  })

  type Block = RoutineDraft['blocks'][number]

  const block = (cls = push, sets = 1): Block => ({
    blockId: uuid(),
    classId: cls.id,
    targetReps: 10,
    targetSeconds: null,
    restSeconds: 60,
    sets: Array.from({ length: sets }, () => ({ id: uuid(), exerciseId: cls.a })),
  })

  const biSet = (): Block => {
    const b = block(push)
    return {
      ...b,
      secondary: { classId: pull.id, targetReps: 8, targetSeconds: null },
      sets: b.sets.map((s) => ({ ...s, secondaryId: uuid(), secondaryExerciseId: pull.a })),
    }
  }

  const newDraft = (blocks: Block[] = [block()]): RoutineDraft => ({
    routineId: uuid(),
    isNew: true,
    name: 'Treino',
    isCircuit: false,
    interExerciseRestSeconds: null,
    roundRestSeconds: null,
    circuitRestSeconds: null,
    targetSessions: null,
    newClasses: [],
    blocks,
  })

  async function create(draft = newDraft()) {
    expect(await saveRoutine(ana, draft)).toEqual(OK)
    return { ...draft, isNew: false }
  }

  /** Everything stored for a routine, soft-deleted rows and periods included. */
  const stored = (routineId: string) =>
    t.asOwner(async (trx) => ({
      routine: await trx.selectFrom('routines').selectAll().where('id', '=', routineId).execute(),
      rows: await trx
        .selectFrom('routine_exercises')
        .selectAll()
        .where('routine_id', '=', routineId)
        .orderBy('display_order')
        .orderBy('set_number')
        .orderBy('superset_position')
        .orderBy('id')
        .execute(),
      periods: await trx
        .selectFrom('routine_periods')
        .selectAll()
        .where('routine_id', '=', routineId)
        .execute(),
    }))

  const current = async (routineId: string) =>
    (await stored(routineId)).rows.filter((r) => !r.deleted_at)
  const row = async (routineId: string, rowId: string) =>
    (await stored(routineId)).rows.find((r) => r.id === rowId)!

  it('creates a routine with its rows and a period starting today, and reads it back', async () => {
    const draft = { ...newDraft([block(push, 2), block(pull)]), targetSessions: 45 }
    await create(draft)

    const { rows, periods } = await stored(draft.routineId)
    expect(rows.map((r) => [r.id, r.display_order, r.set_number, r.sets])).toEqual([
      [draft.blocks[0].sets[0].id, 0, 1, 2],
      [draft.blocks[0].sets[1].id, 0, 2, 2],
      [draft.blocks[1].sets[0].id, 1, 1, 1],
    ])
    expect(periods).toMatchObject([{ target_sessions: 45, user_id: ana.userId, completed_at: null }])
    expect(toBrasiliaDate(periods[0].started_at)).toBe(today())

    const read = await getRoutine(ana, draft.routineId)
    expect(read.ok && read.data.rows.map((r) => r.exercises.exercise_classes.name)).toEqual([
      'Flexão',
      'Flexão',
      'Remada',
    ])
    const options = await listExerciseOptions(ana)
    expect(options.ok && options.data.map((e) => e.variant)).toEqual(['A', 'B', 'A', 'B'])
  })

  it('edits: add, remove, reorder and change a variant', async () => {
    const first = block(push, 2)
    const second = block(pull)
    const draft = await create(newDraft([first, second]))
    const added = block(pull)

    expect(
      await saveRoutine(ana, {
        ...draft,
        name: 'Novo nome',
        targetSessions: 9,
        blocks: [added, { ...first, sets: [{ ...first.sets[1], exerciseId: push.b }] }],
      }),
    ).toEqual(OK)

    expect((await current(draft.routineId)).map((r) => r.id)).toEqual([
      added.sets[0].id,
      first.sets[1].id,
    ])
    expect(await row(draft.routineId, first.sets[1].id)).toMatchObject({
      exercise_id: push.b,
      set_number: 1,
      sets: 1,
      display_order: 1,
    })
    // Removed rows stay, with their exercise, for the history.
    for (const gone of [first.sets[0].id, second.sets[0].id]) {
      expect(await row(draft.routineId, gone)).toMatchObject({ deleted_at: expect.any(String) })
    }
    const { routine, periods } = await stored(draft.routineId)
    expect(routine[0].name).toBe('Novo nome')
    // The goal is only set on creation.
    expect(periods).toEqual([])
  })

  it('adds and removes a bi-set', async () => {
    const plain = block(push)
    const draft = await create(newDraft([plain]))
    const paired: Block = {
      ...plain,
      secondary: { classId: pull.id, targetReps: 8, targetSeconds: null },
      sets: [{ ...plain.sets[0], secondaryId: uuid(), secondaryExerciseId: pull.b }],
    }

    expect(await saveRoutine(ana, { ...draft, blocks: [paired] })).toEqual(OK)
    expect((await current(draft.routineId)).map((r) => [r.superset_position, r.block_id])).toEqual([
      [0, plain.blockId],
      [1, plain.blockId],
    ])

    expect(await saveRoutine(ana, draft)).toEqual(OK)
    expect((await current(draft.routineId)).map((r) => r.id)).toEqual([plain.sets[0].id])
    expect(await row(draft.routineId, paired.sets[0].secondaryId!)).toMatchObject({
      exercise_id: pull.b,
      deleted_at: expect.any(String),
    })
  })

  it('switches to Circuito, dropping the secondary and collapsing to rounds', async () => {
    const paired = biSet()
    const draft = await create(newDraft([paired]))
    const kept = paired.sets[0].id
    const rounds = [kept, uuid(), uuid()].map((id) => ({ id, exerciseId: push.a }))

    expect(
      await saveRoutine(ana, {
        ...draft,
        isCircuit: true,
        circuitRestSeconds: 15,
        roundRestSeconds: 90,
        blocks: [{ ...paired, secondary: undefined, sets: rounds }],
      }),
    ).toEqual(OK)

    expect((await current(draft.routineId)).map((r) => r.id)).toEqual(rounds.map((r) => r.id))
    expect((await stored(draft.routineId)).routine[0]).toMatchObject({
      is_circuit: true,
      round_rest_seconds: 90,
    })
  })

  it('does nothing new when a draft is sent again', async () => {
    const draft = { ...newDraft([biSet()]), targetSessions: 10 }
    await create(draft)
    const before = await stored(draft.routineId)

    expect(await saveRoutine(ana, draft)).toEqual(OK)

    expect(await stored(draft.routineId)).toEqual(before)
  })

  it('changes nothing when a save fails midway', async () => {
    const draft = await create(newDraft([block(push, 2)]))
    const before = await stored(draft.routineId)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Fails on the last write, after the routine, the soft delete and the update.
    await t.asOwner((trx) =>
      sql`alter table routine_exercises add constraint boom check (target_reps <> 999) not valid`
        .execute(trx),
    )
    const edited = {
      ...draft,
      name: 'Mudou',
      blocks: [
        { ...draft.blocks[0], sets: [draft.blocks[0].sets[0]] },
        { ...block(pull), targetReps: 999 },
      ],
    }

    expect(await saveRoutine(ana, edited)).toEqual({ ok: false, code: 'unavailable' })
    expect(await stored(draft.routineId)).toEqual(before)

    const fresh = { ...newDraft([{ ...block(), targetReps: 999 }]), targetSessions: 5 }
    expect(await saveRoutine(ana, fresh)).toEqual({ ok: false, code: 'unavailable' })
    expect(await stored(fresh.routineId)).toEqual({ routine: [], rows: [], periods: [] })

    await t.asOwner((trx) => sql`alter table routine_exercises drop constraint boom`.execute(trx))
    log.mockRestore()
  })

  it("refuses another routine's row ids", async () => {
    const theirs = block()
    const other = newDraft([theirs])
    expect(await saveRoutine(bia, other)).toEqual(OK)
    const mine = await create()
    const before = [await stored(mine.routineId), await stored(other.routineId)]
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await saveRoutine(ana, { ...mine, name: 'X', blocks: [theirs] }))
      .toEqual({ ok: false, code: 'conflict' })

    expect([await stored(mine.routineId), await stored(other.routineId)]).toEqual(before)
    log.mockRestore()
  })

  it('shows and changes nothing for a second user', async () => {
    const draft = await create()
    const before = await stored(draft.routineId)

    expect(await getRoutine(bia, draft.routineId)).toEqual(notFound)
    expect(await saveRoutine(bia, { ...draft, name: 'X' })).toEqual(notFound)
    expect(await saveRoutine(bia, { ...draft, name: 'X', isNew: true, targetSessions: 3 }))
      .toEqual(notFound)
    expect(await setRoutineArchived(bia, draft.routineId, true)).toEqual(notFound)
    const list = await listRoutines(bia)
    const ids = list.ok && [...list.data.active, ...list.data.archived].map((r) => r.id)
    expect(ids).not.toContain(draft.routineId)
    expect(await stored(draft.routineId)).toEqual(before)
  })

  it('archives and restores', async () => {
    const { routineId } = await create()
    const lists = async () => {
      const result = await listRoutines(ana)
      if (!result.ok) throw new Error(result.code)
      return result.data
    }

    expect(await setRoutineArchived(ana, routineId, true)).toEqual(OK)
    const archivedAt = (await stored(routineId)).routine[0].archived_at
    expect(await setRoutineArchived(ana, routineId, true)).toEqual(OK)
    expect((await stored(routineId)).routine[0].archived_at).toBe(archivedAt)
    expect((await lists()).archived.map((r) => r.id)).toContain(routineId)

    expect(await setRoutineArchived(ana, routineId, false)).toEqual(OK)
    expect((await lists()).active.map((r) => r.id)).toContain(routineId)
  })

  it('creates a typed class with the routine, for admins only', async () => {
    const typed = (name: string) => {
      const c = { id: uuid(), name, variant: { id: uuid(), name: 'Padrão' } }
      const b = block({ id: c.id, a: c.variant.id, b: '' })
      return { ...newDraft([b]), newClasses: [c] }
    }
    const classes = () =>
      t.asOwner((trx) => trx.selectFrom('exercise_classes').select('name').execute())

    const refused = typed('Prancha')
    expect(await saveRoutine(ana, refused)).toEqual({ ok: false, code: 'forbidden' })
    expect((await stored(refused.routineId)).routine).toEqual([])
    expect((await classes()).map((c) => c.name)).not.toContain('Prancha')

    const draft = typed('Prancha')
    expect(await saveRoutine(admin, draft)).toEqual(OK)
    expect(await saveRoutine(admin, draft)).toEqual(OK)
    expect((await classes()).filter((c) => c.name === 'Prancha')).toHaveLength(1)

    // A class left without variants by the old form is reused.
    await t.asOwner((trx) => trx.insertInto('exercise_classes').values({ name: 'Ponte' }).execute())
    const again = typed('ponte')
    expect(await saveRoutine(admin, again)).toEqual(OK)
    expect((await classes()).filter((c) => c.name.toLowerCase() === 'ponte')).toHaveLength(1)
    const read = await getRoutine(admin, again.routineId)
    expect(read.ok && read.data.rows[0].exercises.exercise_classes.name).toBe('Ponte')
  })

  it('rejects bad drafts before writing', async () => {
    const invalid = { ok: false, code: 'invalid' }
    const unknown = block({ id: push.id, a: uuid(), b: '' })
    const mismatched = block({ id: push.id, a: pull.a, b: '' })
    const twice = block()

    for (const [draft, result] of [
      [{ ...newDraft(), name: ' ' }, invalid],
      [newDraft([twice, { ...twice, blockId: uuid() }]), invalid],
      [newDraft([mismatched]), invalid],
      [newDraft([unknown]), notFound],
    ] as const) {
      expect(await saveRoutine(ana, draft)).toEqual(result)
      expect((await stored(draft.routineId)).routine).toEqual([])
    }
    expect(await saveRoutine(null, newDraft())).toEqual({ ok: false, code: 'unauthenticated' })
  })
})
