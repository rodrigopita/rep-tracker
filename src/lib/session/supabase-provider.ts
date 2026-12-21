import 'server-only'
import { supabaseServerAuth } from '@/lib/supabase-server'
import type { SessionProvider } from './types'

// No app_users lookup: until cutover the database is Supabase's, which lacks that table.
export const supabaseProvider: SessionProvider = async () => {
  const auth = await supabaseServerAuth()
  const { data: { user } } = await auth.getUser()
  if (!user) return null

  return {
    userId: user.id,
    email: user.email ?? null,
    displayName:
      user.user_metadata?.full_name
      ?? user.user_metadata?.name
      ?? user.email?.split('@')[0]
      ?? null,
    isAdmin: user.id === process.env.ADMIN_USER_ID,
  }
}
