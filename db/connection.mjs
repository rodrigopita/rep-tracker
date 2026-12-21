import { SUPABASE_CA } from './supabase-ca.mjs'

const LOCAL = /^(localhost|127\.0\.0\.1|\[?::1\]?)$/

/**
 * Options for `pg` that always encrypt and verify a remote connection. By itself `pg`
 * connects in the clear when the URL has no sslmode, as in the one Supabase shows.
 * @param {string} url
 * @returns {{ connectionString: string, ssl?: { ca?: string } }}
 */
export function connectionOptions(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    // The original error quotes the URL, password included.
    throw new Error('The database URL is not valid. Percent-encode special characters in the password.')
  }
  // ?host= would override the host checked here.
  if (parsed.searchParams.has('host') || !parsed.hostname) {
    throw new Error('The database URL must have the host in its usual place.')
  }
  if (LOCAL.test(parsed.hostname)) return { connectionString: url }

  // sslmode in the URL would win over the ssl option.
  for (const name of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) {
    parsed.searchParams.delete(name)
  }
  const supabase = /(^|\.)supabase\.(co|com)$/i.test(parsed.hostname)
  return { connectionString: parsed.toString(), ssl: supabase ? { ca: SUPABASE_CA } : {} }
}
