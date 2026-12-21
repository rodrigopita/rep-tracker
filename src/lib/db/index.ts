// The database module: the only code that may import kysely or pg.
import { sql, type Selectable, type Transaction } from 'kysely'
import { getDb } from './client'
import type { AppUsers, DB } from './types'

export { sql }
export { setDbForTesting } from './client'
export type { DB }
export type UserTransaction = Transaction<DB>
export type AppUser = Selectable<AppUsers>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Runs `fn` in a transaction that acts as `userId`, which must come from the session and
 * never from request input. Use only `trx` inside: another connection has no user.
 * Queries should still filter by user: until cutover the app connects as the owner,
 * which row level security does not restrict.
 */
export async function withUser<T>(userId: string, fn: (trx: UserTransaction) => Promise<T>) {
  if (!UUID.test(userId)) throw new Error('withUser: userId is not a uuid')

  return getDb()
    .transaction()
    .execute(async (trx) => {
      await sql`select set_config('app.user_id', ${userId}, true)`.execute(trx)
      return fn(trx)
    })
}

/** Sign-in lookup, usable before the user is known. Needs the Neon schema. */
export async function findUserByAuthId(authUserId: string) {
  const { rows } = await sql<AppUser>`
    select * from app.find_user_by_auth_id(${authUserId})`.execute(getDb())
  return rows.at(0)
}
