import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'
import { typeParsers } from './parsers'
import type { DB } from './types'

export const pgTypes: pg.CustomTypesConfig = {
  getTypeParser: (oid, format) =>
    (format !== 'binary' && typeParsers[oid as keyof typeof typeParsers]) ||
    pg.types.getTypeParser(oid, format),
}

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, types: pgTypes })
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) })
}
