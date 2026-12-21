import { attachDatabasePool } from '@vercel/functions'
import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'
import { connectionOptions } from '../../../db/connection.mjs'
import { typeParsers } from './parsers'
import type { DB } from './types'

export const pgTypes: pg.CustomTypesConfig = {
  getTypeParser: (oid, format) =>
    (format !== 'binary' && typeParsers[oid as keyof typeof typeParsers]) ||
    pg.types.getTypeParser(oid, format),
}

const shared = globalThis as unknown as { repDb?: Kysely<DB>; repTestDb?: Kysely<DB> | null }

function createSharedDb() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set')

  const pool = new pg.Pool({
    ...connectionOptions(connectionString),
    types: pgTypes,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 5000,
  })
  // Without a listener, an error on an idle connection crashes the process.
  pool.on('error', (error) => console.error('Database pool:', error.message))
  // Lets Vercel close idle connections before it suspends the function.
  attachDatabasePool(pool)

  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) })
}

/** The shared pool, created on first use. */
export function getDb() {
  return shared.repTestDb ?? (shared.repDb ??= createSharedDb())
}

/** Makes `getDb` and `withUser` use a test database; `null` undoes it. */
export function setDbForTesting(db: Kysely<DB> | null) {
  shared.repTestDb = db
}
