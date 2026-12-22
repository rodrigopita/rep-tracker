import RoutinesClient from '@/components/RoutinesClient'
import { listRoutines } from '@/lib/services/routines'
import { getSessionUser } from '@/lib/session'

export default async function RoutinesPage() {
  const routines = await listRoutines(await getSessionUser())
  // Shows error.tsx.
  if (!routines.ok) throw new Error(`Routines: ${routines.code}`)

  return <RoutinesClient routines={routines.data.active} archivedRoutines={routines.data.archived} />
}
