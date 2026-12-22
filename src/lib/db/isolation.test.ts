// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findUserByAuthId, setDbForTesting, sql, withUser, type UserTransaction } from '.'
import { createTestDb, type TestDb } from './test-db'

let test: TestDb

type Row = Record<string, unknown>

/** The rows one user owns, one per table. */
type Owned = Awaited<ReturnType<typeof seed>>

let alice: Owned
let bob: Owned
let library: { classId: string; exerciseId: string }
let adminId: string

const run = async (trx: UserTransaction | TestDb['db'], query: string) =>
  (await sql.raw<Row>(query).execute(trx)).rows

const insert = async (trx: UserTransaction, table: string, values: Row) => {
  const columns = Object.keys(values)
  const { rows } = await sql<{ id: string }>`
    insert into ${sql.table(table)} (${sql.join(columns.map((column) => sql.ref(column)))})
    values (${sql.join(Object.values(values))})
    returning id`.execute(trx)
  return rows[0].id
}

/** Runs `fn` as a user and rolls everything back. */
async function attempt<T>(userId: string, fn: (trx: UserTransaction) => Promise<T>) {
  const rollback = new Error('rollback')
  let result: T | undefined
  await withUser(userId, async (trx) => {
    result = await fn(trx)
    throw rollback
  }).catch((error) => {
    if (error !== rollback) throw error
  })
  return result as T
}

async function seed(name: string) {
  const userId = await test.createUser({ auth_user_id: `auth-${name}` })

  return test.asOwner(async (trx) => {
    const routineId = await insert(trx, 'routines', { name, user_id: userId })
    const routineExerciseId = await insert(trx, 'routine_exercises', {
      routine_id: routineId,
      exercise_id: library.exerciseId,
    })
    const periodId = await insert(trx, 'routine_periods', {
      routine_id: routineId,
      user_id: userId,
      target_sessions: 3,
    })
    const sessionId = await insert(trx, 'workout_sessions', {
      routine_id: routineId,
      user_id: userId,
    })
    const setId = await insert(trx, 'workout_sets', {
      session_id: sessionId,
      routine_exercise_id: routineExerciseId,
      set_number: 1,
      target_reps: 10,
    })
    const achievementId = await insert(trx, 'user_achievements', {
      user_id: userId,
      achievement_key: 'first',
      achievement_id: 'first',
    })
    return { userId, routineId, routineExerciseId, periodId, sessionId, setId, achievementId }
  })
}

beforeAll(async () => {
  test = await createTestDb()
  setDbForTesting(test.db)
  library = await test.asOwner(async (trx) => {
    const classId = await insert(trx, 'exercise_classes', { name: 'push-up' })
    const exerciseId = await insert(trx, 'exercises', { class_id: classId, variant: 'standard' })
    return { classId, exerciseId }
  })
  alice = await seed('alice')
  bob = await seed('bob')
  adminId = await test.createUser({ is_admin: true })
})

afterAll(async () => {
  setDbForTesting(null)
  await test.destroy()
})

/**
 * Every user-owned table: what rep_app may do to it, which seeded row belongs to a user,
 * and an insert that would create a row in that user's name.
 */
const USER_TABLES: {
  table: string
  grants: string[]
  rowId: (owner: Owned) => string
  forge: (owner: Owned) => Row
}[] = [
  {
    table: 'app_users',
    grants: ['SELECT'],
    rowId: (o) => o.userId,
    forge: () => ({ email: 'forged@example.com', display_name: 'Forged' }),
  },
  {
    table: 'routines',
    grants: ['INSERT', 'SELECT', 'UPDATE'],
    rowId: (o) => o.routineId,
    forge: (o) => ({ name: 'forged', user_id: o.userId }),
  },
  {
    table: 'routine_exercises',
    grants: ['INSERT', 'SELECT', 'UPDATE'],
    rowId: (o) => o.routineExerciseId,
    forge: (o) => ({ routine_id: o.routineId, exercise_id: library.exerciseId }),
  },
  {
    table: 'routine_periods',
    grants: ['INSERT', 'SELECT', 'UPDATE'],
    rowId: (o) => o.periodId,
    forge: (o) => ({ routine_id: o.routineId, user_id: o.userId, target_sessions: 1 }),
  },
  {
    table: 'workout_sessions',
    grants: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
    rowId: (o) => o.sessionId,
    forge: (o) => ({ routine_id: o.routineId, user_id: o.userId }),
  },
  {
    table: 'workout_sets',
    grants: ['INSERT', 'SELECT', 'UPDATE'],
    rowId: (o) => o.setId,
    forge: (o) => ({ session_id: o.sessionId, set_number: 2, target_reps: 10 }),
  },
  {
    table: 'user_achievements',
    grants: ['INSERT', 'SELECT'],
    rowId: (o) => o.achievementId,
    forge: (o) => ({ user_id: o.userId, achievement_key: 'x', achievement_id: 'x' }),
  },
]

const LIBRARY_TABLES = ['exercise_classes', 'exercises']

const TABLES = [...USER_TABLES.map((t) => t.table), ...LIBRARY_TABLES]

describe('the restricted role', () => {
  it('is what tests run as, with row level security active', async () => {
    const [role] = await run(
      test.db,
      `select rolname, rolsuper, rolbypassrls, rolcanlogin, row_security_active('routines') as rls
       from pg_roles where rolname = current_user`,
    )

    expect(role).toEqual({
      rolname: 'rep_app',
      rolsuper: false,
      rolbypassrls: false,
      rolcanlogin: false,
      rls: true,
    })
  })

  it('has every public table covered by this suite, with RLS on', async () => {
    const tables = await run(
      test.db,
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')`,
    )

    expect(tables.map((t) => t.relname).sort()).toEqual([...TABLES].sort())
    expect(tables.filter((t) => !t.relrowsecurity)).toEqual([])
  })

  it('cannot change the schema', async () => {
    await expect(run(test.db, 'create table public.mine (id int)')).rejects.toThrow(
      /permission denied/,
    )
    await expect(run(test.db, 'alter table routines disable row level security')).rejects.toThrow(
      /must be owner/,
    )
  })
})

describe.each(USER_TABLES)('$table', ({ table, grants, rowId, forge }) => {
  const ids = (rows: Row[]) => rows.map((row) => row.id)

  /** Bob may act on his own row and never on Alice's, or on none at all without the grant. */
  async function expectOwnRowOnly(privilege: string, query: string) {
    const result = attempt(bob.userId, (trx) => run(trx, query))
    if (!grants.includes(privilege)) {
      await expect(result).rejects.toThrow(/permission denied/)
      return
    }
    expect(ids(await result)).toEqual([rowId(bob)])
  }

  it('has only the grants the app needs', async () => {
    const rows = await run(
      test.db,
      `select privilege_type from information_schema.role_table_grants
       where grantee = 'rep_app' and table_name = '${table}' order by 1`,
    )

    expect(rows.map((row) => row.privilege_type)).toEqual(grants)
  })

  it('reads only its own rows', () => expectOwnRowOnly('SELECT', `select id from ${table}`))

  it('updates only its own rows', () =>
    expectOwnRowOnly('UPDATE', `update ${table} set id = id returning id`))

  it('deletes only its own rows', () =>
    expectOwnRowOnly('DELETE', `delete from ${table} returning id`))

  it('cannot insert as someone else', async () => {
    await expect(
      attempt(bob.userId, (trx) => insert(trx, table, forge(alice))),
    ).rejects.toThrow(grants.includes('INSERT') ? /row-level security/ : /permission denied/)
  })
})

describe('pointing at rows of another user', () => {
  const cases: [string, () => [string, Row]][] = [
    [
      'a session at their routine',
      () => [
        'workout_sessions',
        { user_id: bob.userId, routine_id: alice.routineId },
      ],
    ],
    [
      'a period at their routine',
      () => [
        'routine_periods',
        { user_id: bob.userId, routine_id: alice.routineId, target_sessions: 1 },
      ],
    ],
    [
      'a set at their routine exercise',
      () => [
        'workout_sets',
        {
          session_id: bob.sessionId,
          routine_exercise_id: alice.routineExerciseId,
          set_number: 2,
          target_reps: 1,
        },
      ],
    ],
  ]

  it.each(cases)('rejects inserting %s', async (_, build) => {
    await expect(attempt(bob.userId, (trx) => insert(trx, ...build()))).rejects.toThrow(
      /row-level security/,
    )
  })

  const moves: [string, () => string][] = [
    ['a routine to them', () => `update routines set user_id = '${alice.userId}'`],
    [
      'a routine exercise to their routine',
      () => `update routine_exercises set routine_id = '${alice.routineId}'`,
    ],
    ['a period to them', () => `update routine_periods set user_id = '${alice.userId}'`],
    [
      'a period to their routine',
      () => `update routine_periods set routine_id = '${alice.routineId}'`,
    ],
    ['a session to them', () => `update workout_sessions set user_id = '${alice.userId}'`],
    [
      'a session to their routine',
      () => `update workout_sessions set routine_id = '${alice.routineId}'`,
    ],
    ['a set to their session', () => `update workout_sets set session_id = '${alice.sessionId}'`],
    [
      'a set to their routine exercise',
      () => `update workout_sets set routine_exercise_id = '${alice.routineExerciseId}'`,
    ],
  ]

  it.each(moves)('rejects moving %s', async (_, query) => {
    await expect(attempt(bob.userId, (trx) => run(trx, query()))).rejects.toThrow(
      /row-level security/,
    )
  })
})

describe('the exercise library', () => {
  const writes = (table: string) => [
    `update ${table} set id = id returning id`,
    `delete from ${table} returning id`,
  ]
  // The seeded rows are used by a routine, so only what the test added can be deleted.
  const additions: Record<string, () => Row> = {
    exercise_classes: () => ({ name: 'squat' }),
    exercises: () => ({ class_id: library.classId, variant: 'wide' }),
  }

  it.each(LIBRARY_TABLES)('lets any user read %s but not write it', async (table) => {
    await attempt(bob.userId, async (trx) => {
      expect(await run(trx, `select id from ${table}`)).toHaveLength(1)
      for (const query of writes(table)) expect(await run(trx, query)).toEqual([])
    })
    await expect(
      attempt(bob.userId, (trx) => insert(trx, table, additions[table]())),
    ).rejects.toThrow(/row-level security/)
  })

  it.each(LIBRARY_TABLES)('lets an admin write %s', async (table) => {
    await attempt(adminId, async (trx) => {
      const added = await insert(trx, table, additions[table]())
      expect(await run(trx, writes(table)[0])).toHaveLength(2)
      expect(await run(trx, `delete from ${table} where id = '${added}' returning id`))
        .toHaveLength(1)
    })
  })
})

describe('without a user', () => {
  it.each(TABLES)('sees nothing in %s', async (table) => {
    expect(await run(test.db, `select * from ${table}`)).toEqual([])
  })

  it('cannot insert', async () => {
    await expect(
      run(test.db, `insert into routines (name, user_id) values ('x', '${alice.userId}')`),
    ).rejects.toThrow(/row-level security/)
  })
})

describe('withUser', () => {
  const setting = () => run(test.db, `select current_setting('app.user_id', true) as id`)

  it('does not leak the user to the next transaction', async () => {
    await withUser(alice.userId, (trx) => run(trx, 'select 1'))

    expect(await setting()).toEqual([{ id: '' }])
    expect(await run(test.db, 'select * from routines')).toEqual([])
  })

  it('does not leak the user after an error', async () => {
    await expect(
      withUser(alice.userId, (trx) => run(trx, 'select 1 / 0')),
    ).rejects.toThrow(/division by zero/)

    expect(await setting()).toEqual([{ id: '' }])
    expect(await run(test.db, 'select * from routines')).toEqual([])
  })

  it.each(['', 'alice', "' or true --"])('rejects the user id %j', async (userId) => {
    await expect(withUser(userId, async () => 'ran')).rejects.toThrow('not a uuid')
  })
})

describe('findUserByAuthId', () => {
  it('returns that one user, before any user is set', async () => {
    const user = await findUserByAuthId('auth-alice')

    expect(user).toMatchObject({ id: alice.userId, auth_user_id: 'auth-alice' })
    expect(user?.created_at).toBe(new Date(user!.created_at).toISOString())
    expect(
      await run(test.db, `select id from app.find_user_by_auth_id('auth-alice')`),
    ).toHaveLength(1)
  })

  it.each(['auth-nobody', '%', ''])('finds nobody for %j', async (authUserId) => {
    expect(await findUserByAuthId(authUserId)).toBeUndefined()
  })

  it('is executable by rep_app only', async () => {
    const grantees = await test.asOwner((trx) =>
      run(
        trx,
        `select a.grantee::regrole::text as grantee
         from pg_proc p, aclexplode(p.proacl) a
         where p.oid = 'app.find_user_by_auth_id(text)'::regprocedure order by 1`,
      ),
    )

    expect(grantees.map((row) => row.grantee)).toEqual(['postgres', 'rep_app'])
  })
})
