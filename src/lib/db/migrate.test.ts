// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Only PATH is passed on, so no real database settings can reach the script.
function migrate(url?: string) {
  const env = { PATH: process.env.PATH, ...(url && { DATABASE_URL_UNPOOLED: url }) }
  const result = spawnSync(process.execPath, ['scripts/db-migrate.mjs'], {
    env: env as unknown as NodeJS.ProcessEnv,
    encoding: 'utf8',
  })
  return { status: result.status, output: result.stdout + result.stderr }
}

describe('db:migrate', () => {
  it('does nothing without DATABASE_URL_UNPOOLED', () => {
    const { status, output } = migrate()

    expect(status).toBe(0)
    expect(output).toContain('skipping migrations')
  })

  it.each([
    'postgres://u:secret@db.abc.supabase.co:5432/postgres',
    'postgres://u:secret@aws-0-sa-east-1.pooler.SUPABASE.com:6543/postgres',
    'postgres://u:secret@localhost/postgres?host=db.abc.supabase.co',
  ])('refuses a Supabase host without printing the URL', (url) => {
    const { status, output } = migrate(url)

    expect(status).toBe(1)
    expect(output).toContain('refusing')
    expect(output).not.toContain('secret')
  })

  it('does not print the URL when the connection fails', () => {
    const { status, output } = migrate('postgres://u:secret@127.0.0.1:1/postgres')

    expect(status).toBe(1)
    expect(output).not.toContain('secret')
  })
})
