// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setDbForTesting, sql } from '@/lib/db'
import { createTestDb, type TestDb } from '@/lib/db/test-db'
import type { SessionUser } from '@/lib/session'
import { createClass, createVariant, deleteClass, deleteVariant, listLibrary } from './exercises'

const UNKNOWN = '00000000-0000-4000-8000-000000000000'

// The app connects as the owner until cutover and as rep_app after it: both must hold.
describe.each(['owner', 'rep_app'] as const)('exercise service as %s', (role) => {
  let t: TestDb
  let admin: SessionUser
  let athlete: SessionUser

  beforeAll(async () => {
    t = await createTestDb()
    const session = async (isAdmin: boolean) => ({
      userId: await t.createUser({ is_admin: isAdmin }),
      email: 'a@example.com',
      displayName: 'A',
      isAdmin,
    })
    admin = await session(true)
    athlete = await session(false)
    if (role === 'owner') await sql`reset role`.execute(t.db)
    setDbForTesting(t.db)
  })

  afterAll(async () => {
    setDbForTesting(null)
    await t.destroy()
  })

  async function newClass(name: string) {
    const result = await createClass(admin, { name, isTimed: false, variant: 'Livre' })
    if (!result.ok) throw new Error(result.code)
    return { id: result.data.id, exerciseId: result.data.exercises[0].id }
  }

  /** Puts an exercise in a routine of the admin's, soft-deleted like a removed one. */
  const useInRoutine = (exerciseId: string, userId = admin.userId) =>
    t.asOwner(async (trx) => {
      const routine = await trx
        .insertInto('routines')
        .values({ name: 'R', user_id: userId })
        .returning('id')
        .executeTakeFirstOrThrow()
      await trx
        .insertInto('routine_exercises')
        .values({
          routine_id: routine.id,
          exercise_id: exerciseId,
          sets: 1,
          target_reps: 1,
          display_order: 0,
          deleted_at: new Date().toISOString(),
        })
        .execute()
    })

  it('lets an admin create, list and delete', async () => {
    const { id, exerciseId } = await newClass('Remada')
    const variant = await createVariant(admin, { classId: id, variant: '  Aberta ' })
    expect(variant).toMatchObject({ ok: true, data: { variant: 'Aberta' } })

    const library = await listLibrary(athlete)
    expect(library.ok && library.data.find((c) => c.id === id)?.exercises.map((e) => e.variant))
      .toEqual(['Aberta', 'Livre'])

    expect(await deleteVariant(admin, exerciseId)).toEqual({ ok: true, data: null })
    expect(await deleteClass(admin, id)).toEqual({ ok: true, data: null })
    const after = await listLibrary(admin)
    expect(after.ok && after.data.some((c) => c.id === id)).toBe(false)
  })

  it('refuses signed-out and non-admin users', async () => {
    const { id, exerciseId } = await newClass('Prancha')
    expect(await listLibrary(null)).toEqual({ ok: false, code: 'unauthenticated' })
    expect(await deleteClass(null, id)).toEqual({ ok: false, code: 'unauthenticated' })

    const forbidden = { ok: false, code: 'forbidden' }
    expect(await createClass(athlete, { name: 'X', isTimed: false, variant: 'Y' })).toEqual(forbidden)
    expect(await createVariant(athlete, { classId: id, variant: 'Y' })).toEqual(forbidden)
    expect(await deleteVariant(athlete, exerciseId)).toEqual(forbidden)
    expect(await deleteClass(athlete, id)).toEqual(forbidden)
  })

  it('reports duplicate names as conflict and keeps nothing half made', async () => {
    const { id } = await newClass('Agachamento')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const conflict = { ok: false, code: 'conflict' }

    expect(await createClass(admin, { name: 'Agachamento', isTimed: false, variant: 'Z' }))
      .toEqual(conflict)
    expect(await createVariant(admin, { classId: id, variant: 'Livre' })).toEqual(conflict)
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Agachamento|Livre/)
    log.mockRestore()
  })

  it('refuses to delete what a routine used', async () => {
    const { id, exerciseId } = await newClass('Barra')
    await useInRoutine(exerciseId)

    expect(await deleteVariant(admin, exerciseId)).toEqual({ ok: false, code: 'conflict' })
    expect(await deleteClass(admin, id)).toEqual({ ok: false, code: 'conflict' })
  })

  it("refuses to delete what another user's routine uses, which RLS hides from the check", async () => {
    const { id, exerciseId } = await newClass('Ponte')
    await useInRoutine(exerciseId, athlete.userId)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await deleteVariant(admin, exerciseId)).toEqual({ ok: false, code: 'conflict' })
    expect(await deleteClass(admin, id)).toEqual({ ok: false, code: 'conflict' })
    log.mockRestore()
  })

  it('reports unknown ids and bad input', async () => {
    const notFound = { ok: false, code: 'not_found' }
    expect(await createVariant(admin, { classId: UNKNOWN, variant: 'Y' })).toEqual(notFound)
    expect(await deleteClass(admin, UNKNOWN)).toEqual(notFound)
    expect(await deleteVariant(admin, UNKNOWN)).toEqual(notFound)

    const invalid = { ok: false, code: 'invalid' }
    expect(await createClass(admin, { name: ' ', isTimed: false, variant: 'Y' })).toEqual(invalid)
    expect(await deleteClass(admin, 'nope')).toEqual(invalid)
  })

  it('reports a database failure as unavailable without logging values', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await t.asOwner((trx) => sql`alter table exercise_classes rename to gone`.execute(trx))

    expect(await createClass(admin, { name: 'Segredo', isTimed: false, variant: 'Y' }))
      .toEqual({ ok: false, code: 'unavailable' })
    expect(log).toHaveBeenCalled()
    expect(JSON.stringify(log.mock.calls)).not.toContain('Segredo')
    log.mockRestore()
  })
})

describe('row level security behind the service', () => {
  it('refuses a session that wrongly claims admin', async () => {
    const t = await createTestDb()
    setDbForTesting(t.db)
    const userId = await t.createUser({ is_admin: false })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(
      await createClass(
        { userId, email: null, displayName: null, isAdmin: true },
        { name: 'X', isTimed: false, variant: 'Y' },
      ),
    ).toEqual({ ok: false, code: 'forbidden' })

    log.mockRestore()
    setDbForTesting(null)
    await t.destroy()
  })
})
