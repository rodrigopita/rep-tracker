import { createBrowserClient } from '@supabase/ssr'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

/** Sign-in only: data goes through the services. */
export const supabaseAuth = createBrowserClient(supabaseUrl, supabaseAnonKey).auth
