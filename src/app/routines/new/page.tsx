import RoutineForm from '@/components/RoutineForm'
import { listExerciseOptions } from '@/lib/services/routines'
import { getSessionUser } from '@/lib/session'

export default async function NewRoutinePage() {
  const user = await getSessionUser()
  const exercises = await listExerciseOptions(user)
  if (!exercises.ok) throw new Error(`Exercises: ${exercises.code}`)

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Novo Treino</h1>
      <RoutineForm allExercises={exercises.data} isAdmin={user?.isAdmin ?? false} />
    </div>
  )
}
