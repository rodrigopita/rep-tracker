// Copies the training data from IMPORT_SOURCE_URL (Supabase) into the empty, migrated
// database at IMPORT_TARGET_URL, in one transaction. See docs/cutover.md.
import { readdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { checkParity, columnTypes, main, readRows, withDatabases } from './lib/import-db.mjs'
import {
  assertEmptyOrWiping,
  assertImportTarget,
  assertMigrated,
  assertWipeFlags,
  Refusal,
} from './lib/import-guards.mjs'
import { TABLES } from './lib/import-tables.mjs'

const ALL_TABLES = ['app_users', ...TABLES.map((table) => table.name)]
const BATCH = 500

await main('db:import', async () => {
  const { values } = parseArgs({
    options: { 'wipe-target': { type: 'boolean' }, 'confirm-host': { type: 'string' } },
  })
  const flags = { wipeTarget: values['wipe-target'], confirmHost: values['confirm-host'] }

  const adminId = process.env.ADMIN_USER_ID?.trim().toLowerCase()
  if (!adminId) throw new Refusal('ADMIN_USER_ID is not set')

  const checkTarget = (target) => {
    assertImportTarget(target)
    assertWipeFlags(flags, target.host)
  }

  await withDatabases({ targetBegin: 'begin', checkTarget }, async ({ source, target }) => {
    await assertTargetReady(target)

    // Columns are compared before anything is written.
    const types = {}
    for (const table of TABLES) {
      await columnTypes(source, 'source', table)
      types[table.name] = await columnTypes(target, 'target', table)
    }

    const names = ALL_TABLES.map((table) => `public.${table}`).join(', ')
    // Blocks other writers until commit, so the emptiness check stays true.
    await target.query(`lock table ${names} in exclusive mode`)

    const hasRows = {}
    for (const table of ALL_TABLES) {
      const { rows } = await target.query(`select exists (select 1 from public.${table}) as filled`)
      hasRows[table] = rows[0].filled
    }
    assertEmptyOrWiping(hasRows, flags.wipeTarget)
    if (flags.wipeTarget) {
      // No cascade: an unknown table referencing these must stop the wipe.
      await target.query(`truncate ${names}`)
      console.log('target wiped (kept only if the import succeeds)')
    }

    const users = await seedUsers(source, target, adminId)
    console.log(`app_users: ${users} seeded`)

    for (const table of TABLES) {
      const rows = await readRows(source, table)
      await insertRows(target, table, types[table.name], rows)
      console.log(`${table.name}: ${rows.length} copied`)
    }

    const different = await checkParity(source, target)
    if (different.length) {
      throw new Refusal(
        `parity failed for ${different.join(', ')} against the same source snapshot. ` +
          'Rolled back, the target is unchanged',
      )
    }

    try {
      const { command } = await target.query('commit')
      // Postgres answers "rollback" to a commit of a failed transaction.
      if (command !== 'COMMIT') throw new Error(`commit answered ${command}`)
    } catch (error) {
      throw new Refusal(`commit failed (${error.message}). Run db:parity to see what the target holds`)
    }
    console.log('import committed')
  })
})

async function assertTargetReady(target) {
  const { rows } = await target.query(
    `select to_regclass('auth.users') is not null as supabase,
            to_regclass('public.pgmigrations') is not null as migrated`,
  )
  // Catches a Supabase database reached by an address the host check cannot recognise.
  if (rows[0].supabase) throw new Refusal('refusing to write: the target has auth.users (Supabase)')

  const applied = rows[0].migrated
    ? (await target.query('select name from public.pgmigrations')).rows.map((row) => row.name)
    : []
  const files = await readdir(fileURLToPath(new URL('../db/migrations/', import.meta.url)))
  assertMigrated(
    applied,
    files.filter((file) => file.endsWith('.sql')).map((file) => file.slice(0, -4)).sort(),
  )
}

// Only the users that own rows, plus the admin. auth_user_id keeps the Supabase id, so the
// app recognises the signed-in user right after the switch.
async function seedUsers(source, target, adminId) {
  const owners = TABLES.filter((table) => table.columns.includes('user_id'))
    .map((table) => `select user_id::text as id from public.${table.name} where user_id is not null`)
    .join(' union ')
  const { rows: ownerRows } = await source.query(owners)
  const ids = [...new Set([...ownerRows.map((row) => row.id), adminId])]

  const { rows: users } = await source.query(
    `select id::text as id,
            lower(email) as email,
            coalesce(
              case when btrim(raw_user_meta_data ->> 'full_name') <> ''
                then raw_user_meta_data ->> 'full_name' end,
              case when btrim(raw_user_meta_data ->> 'name') <> ''
                then raw_user_meta_data ->> 'name' end,
              split_part(lower(email), '@', 1)
            ) as display_name
     from auth.users where id::text = any($1)`,
    [ids],
  )

  const found = new Set(users.map((user) => user.id))
  if (!found.has(adminId)) throw new Refusal('ADMIN_USER_ID is not in the source auth.users')
  const orphans = ids.filter((id) => !found.has(id))
  if (orphans.length) throw new Refusal(`rows owned by users missing from auth.users: ${orphans.join(', ')}`)

  for (const user of users) {
    if (!user.email) throw new Refusal(`user ${user.id} has no email in the source`)
    await target.query(
      `insert into public.app_users (id, email, display_name, is_admin, auth_user_id)
       values ($1::uuid, $2, $3, $4::boolean, $5)`,
      [user.id, user.email, user.display_name, String(user.id === adminId), user.id],
    )
  }
  return users.length
}

async function insertRows(target, table, types, rows) {
  const { columns } = table
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH)
    const tuples = batch.map((_, r) => {
      const cells = columns.map((column, c) => `$${r * columns.length + c + 1}::${types[column]}`)
      return `(${cells.join(', ')})`
    })
    await target.query(
      `insert into public.${table.name} (${columns.join(', ')}) values ${tuples.join(', ')}`,
      batch.flat(),
    )
  }
}
