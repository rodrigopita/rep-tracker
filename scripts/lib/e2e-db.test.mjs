// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertLocalDatabase } from './e2e-db.mjs'

afterEach(() => vi.unstubAllEnvs())

describe('assertLocalDatabase', () => {
  it.each(['127.0.0.1', 'localhost'])('accepts %s', (host) => {
    expect(() => assertLocalDatabase(`postgres://u:p@${host}:5432/db`)).not.toThrow()
  })

  it.each([
    'postgres://u:p@ep-cool-name.sa-east-1.aws.neon.tech/db',
    'postgres://u:p@db.abc.supabase.co:5432/postgres',
    'postgres://u:p@10.0.0.5:5432/db',
    'postgres://u:p@localhost:5432/db?host=db.example.com',
    '',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabase(url)).toThrow(/E2E/)
  })

  it('refuses a host that only PGHOST supplies', () => {
    vi.stubEnv('PGHOST', 'db.example.com')
    expect(() => assertLocalDatabase('postgres:///db')).toThrow(/not local/)
  })
})
