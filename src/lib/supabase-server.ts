import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

/**
 * Supabase sign-in for server components and server actions. Only `auth` is handed out:
 * data goes through the services.
 * Reads the session from cookies; cookie writes are swallowed in server components
 * (the middleware handles session refresh).
 */
export async function supabaseServerAuth() {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // Server components cannot set cookies; middleware handles session refresh.
          }
        },
      },
    }
  ).auth
}
