// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { applyMigrations } from '../../db/apply-migrations.mjs'
import {
  assertColumns,
  assertDifferentDatabases,
  assertEmptyOrWiping,
  assertImportTarget,
  assertMigrated,
  assertWipeFlags,
  describeTarget,
  isSupabaseHost,
  redact,
} from './import-guards.mjs'
import { TABLES } from './import-tables.mjs'

const describeUrl = (url) => describeTarget(url, 'IMPORT_TARGET_URL')

describe('target host', () => {
  it.each([
    'db.abc.supabase.co',
    'aws-0-sa-east-1.pooler.supabase.com',
    'DB.ABC.SUPABASE.CO.',
    'supabase.com',
  ])('refuses %s', (host) => {
    expect(() => assertImportTarget({ host })).toThrow(/Supabase/)
  })

  it('allows other hosts', () => {
    expect(isSupabaseHost('ep-x.sa-east-1.aws.neon.tech')).toBe(false)
    expect(isSupabaseHost('notsupabase.com')).toBe(false)
  })

  it('sees the host given as a query parameter', () => {
    const target = describeUrl('postgres://u:p@localhost/db?host=db.abc.supabase.co')
    expect(() => assertImportTarget(target)).toThrow(/Supabase/)
  })

  it.each([
    undefined,
    'db.example.com/neondb',
    'postgres://user:secret@db.example.com',
    'postgres://user:12/34@db.example.com/neondb',
  ])('rejects %s without echoing it', (url) => {
    expect(() => describeUrl(url)).toThrow(/^IMPORT_TARGET_URL (is not set|is not a valid)/)
    expect(() => describeUrl(url)).not.toThrow(/secret|12\/34/)
  })
})

describe('same database', () => {
  const source = describeUrl('postgres://a:b@db.example.com:5432/app')

  it('refuses it, whatever the user or spelling', () => {
    const target = describeUrl('postgresql://c:d@DB.example.com./app')
    expect(() => assertDifferentDatabases(source, target)).toThrow(/same database/)
  })

  it.each(['db.example.com:5432/other', 'db.example.com:6543/app', 'other.example.com/app'])(
    'allows %s',
    (rest) => {
      expect(() =>
        assertDifferentDatabases(source, describeUrl(`postgres://a:b@${rest}`)),
      ).not.toThrow()
    },
  )
})

describe('wiping', () => {
  const host = 'ep-x.neon.tech'

  it('needs the confirmed host', () => {
    expect(() => assertWipeFlags({ wipeTarget: true }, host)).toThrow(/--confirm-host/)
    expect(() => assertWipeFlags({ wipeTarget: true, confirmHost: 'ep-y.neon.tech' }, host)).toThrow()
    expect(() => assertWipeFlags({ wipeTarget: true, confirmHost: host }, host)).not.toThrow()
    expect(() => assertWipeFlags({}, host)).not.toThrow()
  })

  it('refuses a filled target without it', () => {
    const hasRows = { app_users: false, routines: true }
    expect(() => assertEmptyOrWiping(hasRows, undefined)).toThrow(/routines/)
    expect(() => assertEmptyOrWiping(hasRows, true)).not.toThrow()
    expect(() => assertEmptyOrWiping({ app_users: false }, undefined)).not.toThrow()
  })
})

describe('schema', () => {
  it('refuses missing migrations', () => {
    expect(() => assertMigrated(['a'], ['a', 'b'])).toThrow(/lacks migrations: b/)
    expect(() => assertMigrated(['a', 'b'], ['a', 'b'])).not.toThrow()
  })

  it('refuses a column on one side only', () => {
    expect(() => assertColumns('source', 't', ['id', 'new'], ['id'])).toThrow(/unexpected columns new/)
    expect(() => assertColumns('target', 't', ['id'], ['id', 'gone'])).toThrow(/lacks columns gone/)
  })

  it('lists every migrated table and column, parents first', async () => {
    const db = new PGlite()
    await applyMigrations(db)
    const { rows: columns } = await db.query(
      `select table_name, column_name from information_schema.columns
       where table_schema = 'public' and table_name <> 'app_users'`,
    )
    const { rows: keys } = await db.query(
      `select conrelid::regclass::text as child, confrelid::regclass::text as parent
       from pg_constraint where contype = 'f' and confrelid <> 'app_users'::regclass`,
    )
    await db.close()

    expect(columns.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual(
      TABLES.flatMap((t) => t.columns.map((column) => `${t.name}.${column}`)).sort(),
    )
    const order = TABLES.map((t) => t.name)
    for (const { child, parent } of keys) {
      expect(order.indexOf(parent)).toBeLessThan(order.indexOf(child))
    }
  })
})

describe('redact', () => {
  it('removes the URL, user and password', () => {
    const url = 'postgres://postgres.abcref:s3cr%40t@host.example.com/db'
    const message = redact(`bad ${url}: user "postgres.abcref" password s3cr@t / s3cr%40t`, [url])
    expect(message).not.toMatch(/abcref|s3cr/)
  })
})
