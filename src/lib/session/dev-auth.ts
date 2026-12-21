// The only check for development sign-in. Shared by middleware (edge) and the server,
// so no server-only or Node imports here.

export const DEV_AUTH_COOKIE = 'dev_auth'

/**
 * True when DEV_AUTH=1. Throws if that is set where it must never work: on Vercel,
 * or in a production build without DEV_AUTH_E2E=1.
 */
export function devAuthEnabled(env: Record<string, string | undefined> = process.env) {
  if (env.DEV_AUTH !== '1') return false
  if (env.VERCEL !== undefined) {
    throw new Error('DEV_AUTH is set on Vercel. Remove it: development sign-in is refused there.')
  }
  if (env.NODE_ENV === 'production' && env.DEV_AUTH_E2E !== '1') {
    throw new Error('DEV_AUTH is set in production. Only E2E may, with DEV_AUTH_E2E=1.')
  }
  return true
}
