import WorkoutClient from '@/components/WorkoutClient'
import { getSession } from '@/lib/services/sessions'
import { getSessionUser } from '@/lib/session'

export default async function WorkoutPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const result = await getSession(await getSessionUser(), sessionId)

  if (!result.ok) {
    if (result.code === 'not_found' || result.code === 'invalid') {
      return <p className="text-muted-foreground">Sessão não encontrada.</p>
    }
    throw new Error(result.code)
  }

  return <WorkoutClient session={result.data.session} initialSets={result.data.sets} />
}
