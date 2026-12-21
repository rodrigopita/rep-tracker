// Applies the Up sections of db/migrations to an empty PGlite, for tests and type generation.
// Real Postgres goes through node-pg-migrate (scripts/db-migrate.mjs).
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url))

/** @param {import('@electric-sql/pglite').PGlite} pglite */
export async function applyMigrations(pglite) {
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort()

  for (const file of files) {
    const text = await readFile(MIGRATIONS_DIR + file, 'utf8')
    const [, up] = text.split(/^-- Up Migration$/m)
    if (up === undefined) throw new Error(`${file} has no "-- Up Migration" marker`)
    await pglite.exec(up.split(/^-- Down Migration$/m)[0])
  }
}
