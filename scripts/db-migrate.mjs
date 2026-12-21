// Runs db/migrations against DATABASE_URL_UNPOOLED. node-pg-migrate takes an advisory
// lock, which needs a direct connection. Never prints the URL.
import { fileURLToPath } from 'node:url'
import { runner } from 'node-pg-migrate'
import pg from 'pg'

const url = process.env.DATABASE_URL_UNPOOLED

if (!url) {
  console.log('db:migrate: DATABASE_URL_UNPOOLED is not set, skipping migrations')
  process.exit(0)
}

let host
try {
  // The host pg would really connect to, including ?host= and PGHOST. Does not connect.
  host = new pg.Client({ connectionString: url }).host
} catch {
  console.error('db:migrate: DATABASE_URL_UNPOOLED is not a valid connection string')
  process.exit(1)
}

if (/(^|\.)supabase\.(co|com)\.?$/i.test(host)) {
  console.error('db:migrate: refusing to run against Supabase, its schema is frozen')
  process.exit(1)
}

try {
  await runner({
    databaseUrl: url,
    dir: fileURLToPath(new URL('../db/migrations', import.meta.url)),
    direction: 'up',
    migrationsTable: 'pgmigrations',
  })
} catch (error) {
  console.error(`db:migrate: ${String(error.message).replaceAll(url, '[url]')}`)
  process.exit(1)
}
