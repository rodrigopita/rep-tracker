// Shared by db:import and db:parity. Every value is read as text, so nothing goes through
// a JavaScript Date or Number.
import { createHash, randomInt } from 'node:crypto'
import pg from 'pg'
import { assertColumns, assertDifferentDatabases, describeTarget, redact, Refusal } from './import-guards.mjs'
import { TABLES } from './import-tables.mjs'

// Set inside the transaction: the Supabase pooler ignores startup options.
// row_security = off makes a role that policies would filter fail instead of seeing
// fewer rows.
const SETTINGS = `
  set local timezone = 'UTC';
  set local datestyle = 'ISO, MDY';
  set local extra_float_digits = 1;
  set local client_encoding = 'UTF8';
  set local row_security = off;
  set local statement_timeout = 0;
  set local idle_in_transaction_session_timeout = 0;
`

export const READ_ONLY_SNAPSHOT = 'begin isolation level repeatable read read only'

async function open(url, begin) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000 })
  // Without a listener a dropped connection crashes with an unfiltered stack trace.
  // The next query reports the failure.
  client.on('error', () => {})
  await client.connect()
  await client.query(begin)
  await client.query(SETTINGS)
  return client
}

/**
 * Opens one transaction on each side and hands both to `run`. Closing a connection
 * without commit rolls back.
 */
export async function withDatabases({ targetBegin, checkTarget }, run) {
  const urls = [process.env.IMPORT_SOURCE_URL, process.env.IMPORT_TARGET_URL]
  const [sourceUrl, targetUrl] = urls
  const source = describeTarget(sourceUrl, 'IMPORT_SOURCE_URL')
  const target = describeTarget(targetUrl, 'IMPORT_TARGET_URL')
  console.log(`source: host ${source.host}, database ${source.database}`)
  console.log(`target: host ${target.host}, database ${target.database}`)
  assertDifferentDatabases(source, target)
  checkTarget?.(target)

  const clients = []
  const connect = async (side, url, begin) => {
    try {
      const client = await open(url, begin)
      clients.push(client)
      return client
    } catch (error) {
      throw new Refusal(`cannot connect to the ${side}: ${redact(error.message, urls)}`)
    }
  }

  try {
    const sourceClient = await connect('source', sourceUrl, READ_ONLY_SNAPSHOT)
    const targetClient = await connect('target', targetUrl, targetBegin)
    await assertNotSameServerDatabase(sourceClient, targetClient)
    return await run({ source: sourceClient, target: targetClient, targetHost: target.host })
  } finally {
    await Promise.allSettled(clients.map((client) => client.end()))
  }
}

// Two host names can lead to one database (pooled and direct, IP and name). A lock taken
// through the target that the source can see proves they are the same.
async function assertNotSameServerDatabase(source, target) {
  const key = [randomInt(2 ** 31), randomInt(2 ** 31)]
  await target.query('select pg_advisory_xact_lock($1, $2)', key)
  const { rowCount } = await source.query(
    `select 1 from pg_locks
     where locktype = 'advisory' and objsubid = 2 and classid = $1::oid and objid = $2::oid
       and database = (select oid from pg_database where datname = current_database())`,
    key,
  )
  if (rowCount) throw new Refusal('source and target are the same database')
}

/** Column name to type of a public table. */
export async function columnTypes(client, side, table) {
  const { rows } = await client.query(
    `select attname as name, format_type(atttypid, atttypmod) as type
     from pg_attribute
     where attrelid = to_regclass($1) and attnum > 0 and not attisdropped`,
    [`public.${table.name}`],
  )
  assertColumns(side, table.name, rows.map((row) => row.name), table.columns)
  return Object.fromEntries(rows.map((row) => [row.name, row.type]))
}

/** All rows as arrays of text or null, in the order of the fixed column list, sorted by id. */
export async function readRows(client, table) {
  const list = table.columns.map((column) => `t.${column}::text`).join(', ')
  const { rows } = await client.query({
    text: `select ${list} from public.${table.name} t order by t.id`,
    rowMode: 'array',
  })
  return rows
}

function checksum(rows) {
  const hash = createHash('sha256')
  for (const row of rows) hash.update(`${JSON.stringify(row)}\n`)
  return hash.digest('hex')
}

/** Prints count and checksum per table on both sides. Returns the names that differ. */
export async function checkParity(source, target) {
  const report = []
  const different = []
  for (const table of TABLES) {
    await columnTypes(source, 'source', table)
    await columnTypes(target, 'target', table)
    const [a, b] = [await readRows(source, table), await readRows(target, table)]
    const [sumA, sumB] = [checksum(a), checksum(b)]
    const same = a.length === b.length && sumA === sumB
    if (!same) different.push(table.name)
    report.push([
      table.name,
      String(a.length),
      String(b.length),
      sumA.slice(0, 16),
      sumB.slice(0, 16),
      same ? 'ok' : 'DIFFERENT',
    ])
  }
  printTable(['table', 'source rows', 'target rows', 'source checksum', 'target checksum', 'result'], report)
  return different
}

function printTable(head, rows) {
  const widths = head.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i].length)))
  const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()
  console.log([line(head), ...rows.map(line)].join('\n'))
}

/** Runs a command, printing failures without credentials. */
export async function main(name, run) {
  try {
    await run()
  } catch (error) {
    const urls = [process.env.IMPORT_SOURCE_URL, process.env.IMPORT_TARGET_URL]
    console.error(`${name}: ${redact(error.message, urls)}`)
    process.exitCode = 1
  }
}
