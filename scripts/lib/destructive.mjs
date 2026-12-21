// What db:reset and db:delete-archived delete, and how they ask before deleting.
// Imports nothing from src. `db` is anything with query(text, params): a pg Client or PGlite.
import { createInterface } from 'node:readline'
import pg from 'pg'
import { connectionOptions } from '../../db/connection.mjs'
import { describeTarget, redact, Refusal } from './import-guards.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const count = async (db, sql, userId) => Number((await db.query(sql, [userId])).rows[0].count)

// In delete order. Each entry is [table, rows of the user].
const RESET = [
  ['user_achievements', 'user_achievements where user_id = $1'],
  ['routine_periods', 'routine_periods where user_id = $1'],
  ['workout_sets', 'workout_sets where session_id in (select id from workout_sessions where user_id = $1)'],
  ['workout_sessions', 'workout_sessions where user_id = $1'],
]

export const resetTrainingData = {
  note: 'Routines, exercises and the library are kept.',
  async prepare(db, userId) {
    const rows = []
    for (const [table, from] of RESET) {
      rows.push([table, await count(db, `select count(*) from ${from}`, userId)])
    }
    return {
      rows,
      async run() {
        for (const [i, [, from]] of RESET.entries()) {
          const deleted = (await db.query(`delete from ${from} returning 1`, [userId])).rows.length
          assertCount(RESET[i][0], deleted, rows[i][1])
        }
      },
    }
  },
}

const ARCHIVED = 'select id from routines where user_id = $1 and archived_at is not null'
const ON_ARCHIVED = `routine_id in (${ARCHIVED})`

export const deleteArchivedRoutines = {
  note: 'The exercise library and routines that are not archived are kept.',
  async prepare(db, userId) {
    const routines = (await db.query(`${ARCHIVED.replace('select id', 'select id, name')} order by name`, [userId])).rows
    const n = (sql) => count(db, `select count(*) from ${sql}`, userId)

    // Everything below the routines goes by cascade, whoever it belongs to.
    const rows = [
      ['routines', routines.length],
      ['routine_exercises', await n(`routine_exercises where ${ON_ARCHIVED}`)],
      ['routine_periods', await n(`routine_periods where ${ON_ARCHIVED}`)],
      ['workout_sessions', await n(`workout_sessions where ${ON_ARCHIVED}`)],
      ['workout_sets', await n(`workout_sets where session_id in (select id from workout_sessions where ${ON_ARCHIVED})`)],
    ]

    const warnings = []
    const foreign =
      (await n(`workout_sessions where ${ON_ARCHIVED} and user_id is distinct from $1`)) +
      (await n(`routine_periods where ${ON_ARCHIVED} and user_id <> $1`))
    if (foreign) warnings.push(`${foreign} of the sessions and periods above belong to OTHER users`)
    const unlinked = await n(`workout_sets
      where routine_exercise_id in (select id from routine_exercises where ${ON_ARCHIVED})
      and session_id not in (select id from workout_sessions where ${ON_ARCHIVED})`)
    if (unlinked) warnings.push(`${unlinked} sets of other routines are kept but lose their exercise`)

    return {
      rows,
      warnings,
      list: routines.map((r) => `${r.name} (${r.id})`),
      async run() {
        const sql = 'delete from routines where user_id = $1 and archived_at is not null returning 1'
        assertCount('routines', (await db.query(sql, [userId])).rows.length, routines.length)
      },
    }
  },
}

function assertCount(table, deleted, announced) {
  if (deleted !== announced) {
    throw new Refusal(`${table}: would delete ${deleted} rows, not the ${announced} announced`)
  }
}

/** RLS hides rows from other roles (they would count as zero), and rep_app may not delete. */
async function assertOwner(db) {
  const { rows } = await db.query(`
    select current_user as user, bool_and(pg_has_role(current_user, relowner, 'USAGE')) as owner
    from pg_class where oid = any(array['user_achievements', 'routine_periods', 'workout_sets',
      'workout_sessions', 'routines', 'routine_exercises']::regclass[])`)
  if (!rows[0].owner) {
    throw new Refusal(
      `role ${rows[0].user} does not own the tables. rep_app has no DELETE grant on most of them: ` +
        'set DATABASE_URL_UNPOOLED to the owner connection',
    )
  }
  return rows[0].user
}

export const confirmsHost = (answer, host) => {
  const normalize = (value) => value.trim().toLowerCase().replace(/\.$/, '')
  return normalize(answer) === normalize(host)
}

/**
 * Counts, shows, asks and deletes in one transaction. Returns whether it deleted.
 * @param {{ target: { host: string, database: string }, userId: string,
 *           ask: (question: string) => Promise<string>, log?: (line: string) => void }} options
 */
export async function runDestructive(db, operation, { target, userId, ask, log = console.log }) {
  if (!userId || !UUID.test(userId)) throw new Refusal('ADMIN_USER_ID is not set or is not a uuid')

  // Repeatable read: what gets deleted is what was counted, even while the app writes.
  await db.query('begin isolation level repeatable read')
  try {
    const user = await assertOwner(db)
    const plan = await operation.prepare(db, userId)

    log(`Host:     ${target.host}`)
    log(`Database: ${target.database}`)
    log(`User:     ${user}`)
    log(`Rows of ${userId} to delete:`)
    for (const [table, rows] of plan.rows) log(`  ${table}: ${rows}`)
    for (const line of plan.list ?? []) log(`  - ${line}`)
    for (const warning of plan.warnings ?? []) log(`WARNING: ${warning}`)
    log(operation.note)

    const empty = plan.rows.every(([, rows]) => !rows)
    const confirmed =
      !empty && confirmsHost(await ask(`Type the database host (${target.host}) to delete: `), target.host)
    if (confirmed) await plan.run()
    await db.query(confirmed ? 'commit' : 'rollback')
    log(empty ? 'Nothing to delete.' : confirmed ? 'Deleted.' : 'Host not confirmed. Nothing was deleted.')
    return confirmed
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}

function askTerminal(question) {
  if (!process.stdin.isTTY) {
    throw new Refusal('the confirmation has to be typed: run this in an interactive terminal')
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    terminal.on('close', () => resolve(''))
    terminal.question(question, (answer) => {
      resolve(answer)
      terminal.close()
    })
  })
}

/** Runs one operation from the command line. Never prints credentials. */
export async function main(name, operation) {
  const variable = process.env.DATABASE_URL_UNPOOLED ? 'DATABASE_URL_UNPOOLED' : 'DATABASE_URL'
  const url = process.env[variable]
  let client
  try {
    const target = describeTarget(url, variable)
    client = new pg.Client(connectionOptions(url))
    // A dropped connection also rejects the pending query, which reports it.
    client.on('error', () => {})
    await client.connect()
    const deleted = await runDestructive(client, operation, {
      target,
      userId: process.env.ADMIN_USER_ID,
      ask: askTerminal,
    })
    if (!deleted) process.exitCode = 1
  } catch (error) {
    // Our own refusals hold no credentials, and redacting would blank "rep_app" in them.
    console.error(`${name}: ${error instanceof Refusal ? error.message : redact(error.message, [url])}`)
    process.exitCode = 1
  } finally {
    await client?.end().catch(() => {})
  }
}
