import { getSessionUser } from '@/lib/session'
import { devAuthEnabled } from '@/lib/session/dev-auth'
import NavClient from './NavClient'

export default async function NavBar() {
  const user = await getSessionUser()

  return (
    <NavClient
      userEmail={user?.email ?? null}
      displayName={user?.displayName ?? null}
      isAdmin={user?.isAdmin ?? false}
      devAuth={devAuthEnabled()}
    />
  )
}
