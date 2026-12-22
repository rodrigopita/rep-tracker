import CalendarClient from '@/components/CalendarClient'
import { readCalendar } from '@/lib/services/reads/calendar'
import { getSessionUser } from '@/lib/session'

export default async function CalendarPage() {
  const sessions = await readCalendar(await getSessionUser())
  // Shows error.tsx. Signed-out visitors never get here: the middleware redirects them.
  if (!sessions.ok) throw new Error(`Calendar: ${sessions.code}`)

  return <CalendarClient sessions={sessions.data} />
}
