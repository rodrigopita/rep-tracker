import { PGlite } from '@electric-sql/pglite'
import { Kysely, PGliteDialect } from 'kysely'
import { applyMigrations } from '../../../db/apply-migrations.mjs'
import { typeParsers } from './parsers'
import type { DB } from './types'

/**
 * A new in-memory database with every migration applied. Call it in `beforeAll` of a test
 * file that starts with `// @vitest-environment node`, and `destroy()` it in `afterAll`.
 */
export async function createTestDb() {
  const pglite = new PGlite({ parsers: typeParsers })
  await applyMigrations(pglite)
  return new Kysely<DB>({ dialect: new PGliteDialect({ pglite }) })
}
