// The refusals of db:import and db:parity, as pure functions. Nothing here connects.
import pg from 'pg'

/** An error whose message is meant for the user. */
export class Refusal extends Error {}

/**
 * Where a connection string really leads, including ?host= and PGHOST.
 * @param {string | undefined} url
 * @param {string} variable name of the environment variable, for messages
 */
export function describeTarget(url, variable) {
  if (!url) throw new Refusal(`${variable} is not set`)

  const invalid = new Refusal(
    `${variable} is not a valid postgres://user:password@host/database connection string ` +
      '(percent-encode special characters in the password)',
  )
  if (!/^postgres(ql)?:\/\//.test(url)) throw invalid

  let client
  try {
    // A database is required: pg would otherwise use the user name, which must not be printed.
    if (new URL(url).pathname.length <= 1) throw invalid
    client = new pg.Client({ connectionString: url })
  } catch {
    throw invalid
  }

  const { host, port, database } = client
  // An "@" here means part of the credentials was read as something else.
  if (!host || !database || `${host}${database}`.includes('@')) throw invalid
  return { host, port, database }
}

export const isSupabaseHost = (host) => /(^|\.)supabase\.(co|com)\.?$/i.test(host)

const normalizeHost = (host) => host.toLowerCase().replace(/\.$/, '')

export function assertDifferentDatabases(source, target) {
  if (
    normalizeHost(source.host) === normalizeHost(target.host) &&
    source.port === target.port &&
    source.database === target.database
  ) {
    throw new Refusal('source and target are the same database')
  }
}

export function assertImportTarget(target) {
  if (isSupabaseHost(target.host)) {
    throw new Refusal(`refusing to write to Supabase (${target.host})`)
  }
}

/** --wipe-target only counts together with the exact target host in --confirm-host. */
export function assertWipeFlags({ wipeTarget, confirmHost }, targetHost) {
  if (!wipeTarget) return
  if (!confirmHost || normalizeHost(confirmHost) !== normalizeHost(targetHost)) {
    throw new Refusal(`--wipe-target needs --confirm-host ${targetHost}`)
  }
}

/** @param {Record<string, boolean>} hasRows table name to whether it has rows */
export function assertEmptyOrWiping(hasRows, wipeTarget) {
  const filled = Object.keys(hasRows).filter((table) => hasRows[table])
  if (filled.length && !wipeTarget) {
    throw new Refusal(
      `the target is not empty (${filled.join(', ')}). ` +
        'To replace its data, pass --wipe-target --confirm-host <target host>',
    )
  }
}

export function assertMigrated(applied, expected) {
  const missing = expected.filter((name) => !applied.includes(name))
  if (missing.length) {
    throw new Refusal(`the target lacks migrations: ${missing.join(', ')}. Run db:migrate first`)
  }
}

/** Both directions: a column only in the database, or only in the fixed list. */
export function assertColumns(side, table, actual, expected) {
  const unknown = actual.filter((column) => !expected.includes(column))
  const missing = expected.filter((column) => !actual.includes(column))
  if (!unknown.length && !missing.length) return

  const parts = []
  if (unknown.length) parts.push(`has unexpected columns ${unknown.join(', ')}`)
  if (missing.length) parts.push(`lacks columns ${missing.join(', ')}`)
  throw new Refusal(`${side} table ${table} ${parts.join(' and ')}`)
}

/** Removes the credentials of every given connection string from a message. */
export function redact(message, urls) {
  const secrets = []
  const users = []
  for (const url of urls) {
    if (!url) continue
    secrets.push(url)
    try {
      const { user, password } = new pg.Client({ connectionString: url })
      if (password) secrets.push(password, encodeURIComponent(password))
      if (user) users.push(user)
    } catch {
      // Not parseable: the whole string above is all there is to remove.
    }
  }
  const text = secrets
    .sort((a, b) => b.length - a.length)
    .reduce((result, secret) => result.replaceAll(secret, '[redacted]'), String(message))
  // A user name only as a whole word, or a short one would eat letters of the message.
  return users
    .sort((a, b) => b.length - a.length)
    .reduce(
      (result, user) =>
        result.replace(new RegExp(`(?<![\\w.])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'g'), '[redacted]'),
      text,
    )
}
