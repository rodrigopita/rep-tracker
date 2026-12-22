import { PGlite } from '@electric-sql/pglite'
import { Kysely, PGliteDialect, sql, type Insertable, type Transaction } from 'kysely'
import { applyMigrations } from '../../../db/apply-migrations.mjs'
import { typeParsers } from './parsers'
import type { AppUsers, DB } from './types'

/**
 * A new in-memory database with every migration applied. Call it in `beforeAll` of a test
 * file that starts with `// @vitest-environment node`, and `destroy()` it in `afterAll`.
 *
 * `db` is restricted like the app (role rep_app, row level security on). To test code that
 * calls `withUser`, pass `db` to `setDbForTesting`.
 */
export async function createTestDb() {
  const pglite = new PGlite({ parsers: typeParsers })
  await applyMigrations(pglite)
  await pglite.exec('set role rep_app')
  const db = new Kysely<DB>({ dialect: new PGliteDialect({ pglite }) })

  /** Runs `fn` as the owner, unrestricted, and commits. For seeding and checking. */
  const asOwner = <T>(fn: (trx: Transaction<DB>) => Promise<T>) =>
    db.transaction().execute(async (trx) => {
      await sql`set local role none`.execute(trx)
      return fn(trx)
    })

  let users = 0
  /** Adds an app user and returns its id. */
  const createUser = async (values: Partial<Insertable<AppUsers>> = {}) => {
    const n = ++users
    const user = await asOwner((trx) =>
      trx
        .insertInto('app_users')
        .values({ email: `user${n}@example.com`, display_name: `User ${n}`, ...values })
        .returning('id')
        .executeTakeFirstOrThrow(),
    )
    return user.id
  }

  return { db, asOwner, createUser, destroy: () => db.destroy() }
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>
