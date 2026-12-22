import 'server-only'
import { cookies } from 'next/headers'
import { DEV_AUTH_COOKIE } from './dev-auth'
import type { SessionProvider } from './types'

/** One fixed user, from env vars, signed in while the cookie is there. */
export const devProvider: SessionProvider = async () => {
  if (!(await cookies()).has(DEV_AUTH_COOKIE)) return null

  const { DEV_AUTH_USER_ID, DEV_AUTH_EMAIL, DEV_AUTH_NAME, DEV_AUTH_ADMIN } = process.env
  if (!DEV_AUTH_USER_ID || !DEV_AUTH_EMAIL) {
    throw new Error('DEV_AUTH needs DEV_AUTH_USER_ID (a uuid) and DEV_AUTH_EMAIL')
  }

  return {
    userId: DEV_AUTH_USER_ID,
    email: DEV_AUTH_EMAIL,
    displayName: DEV_AUTH_NAME || DEV_AUTH_EMAIL.split('@')[0],
    isAdmin: DEV_AUTH_ADMIN === '1',
  }
}
