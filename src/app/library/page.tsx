import LibraryClient from '@/components/LibraryClient'
import { listLibrary } from '@/lib/services/exercises'
import { getSessionUser } from '@/lib/session'

export default async function LibraryPage() {
  const user = await getSessionUser()
  const library = await listLibrary(user)
  // Shows error.tsx. Signed-out visitors never get here: the middleware redirects them.
  if (!library.ok) throw new Error(`Library: ${library.code}`)

  return <LibraryClient classes={library.data} isAdmin={user?.isAdmin ?? false} />
}
