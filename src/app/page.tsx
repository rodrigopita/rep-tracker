import HomeClient from '@/components/HomeClient'
import { readHome } from '@/lib/services/reads/home'
import { getSessionUser } from '@/lib/session'

export default async function HomePage() {
  const home = await readHome(await getSessionUser())
  // Shows error.tsx. Signed-out visitors never get here: the middleware redirects them.
  if (!home.ok) throw new Error(`Home: ${home.code}`)

  return <HomeClient {...home.data} />
}
