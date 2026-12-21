// Generates src/lib/db/types.ts from the migrations applied to a throwaway PGlite.
// With --check it writes nothing and fails when the committed file differs.
import { PGlite } from '@electric-sql/pglite'
import { Kysely, PGliteDialect } from 'kysely'
import { generate, PostgresDialect } from 'kysely-codegen'
import { fileURLToPath } from 'node:url'
import { applyMigrations } from '../db/apply-migrations.mjs'

const check = process.argv.includes('--check')
const pglite = new PGlite()
const db = new Kysely({ dialect: new PGliteDialect({ pglite }) })

try {
  await applyMigrations(pglite)
  await generate({
    db,
    // Must match the runtime parsers in src/lib/db/parsers.ts.
    dialect: new PostgresDialect({ dateParser: 'string', numericParser: 'number' }),
    typeMapping: { timestamptz: 'string' },
    outFile: fileURLToPath(new URL('../src/lib/db/types.ts', import.meta.url)),
    verify: check,
  })
  console.log(check ? 'Database types are up to date.' : 'Wrote src/lib/db/types.ts')
} catch (error) {
  console.error(error.message)
  if (check) console.error('Run `npm run db:types` and commit the result.')
  process.exitCode = 1
} finally {
  await db.destroy()
}
