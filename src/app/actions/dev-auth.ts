'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { DEV_AUTH_COOKIE, devAuthEnabled } from '@/lib/session/dev-auth'

// Actions are public endpoints, so both check the flag themselves.

export async function devSignIn() {
  if (!devAuthEnabled()) throw new Error('Development sign-in is off')
  ;(await cookies()).set(DEV_AUTH_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/' })
  redirect('/')
}

export async function devSignOut() {
  if (!devAuthEnabled()) throw new Error('Development sign-in is off')
  ;(await cookies()).delete(DEV_AUTH_COOKIE)
  redirect('/login')
}
