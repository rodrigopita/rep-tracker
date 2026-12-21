import 'server-only'
import { cache } from 'react'
import { devAuthEnabled } from './dev-auth'
import { devProvider } from './dev-provider'
import { supabaseProvider } from './supabase-provider'
import type { SessionUser } from './types'

export type { SessionUser }

/** The signed-in user, or null. Cached for the duration of a request. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> =>
  devAuthEnabled() ? devProvider() : supabaseProvider(),
)
