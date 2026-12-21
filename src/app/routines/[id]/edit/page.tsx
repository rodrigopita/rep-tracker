import { notFound } from 'next/navigation'
import RoutineForm from '@/components/RoutineForm'
import { getRoutine, listExerciseOptions } from '@/lib/services/routines'
import { getSessionUser } from '@/lib/session'
import type { RoutineExerciseWithExercise } from '@/lib/types'

export default async function EditRoutinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getSessionUser()
  const [stored, exercises] = await Promise.all([getRoutine(user, id), listExerciseOptions(user)])
  if (!stored.ok && (stored.code === 'not_found' || stored.code === 'invalid')) notFound()
  // Shows error.tsx.
  if (!stored.ok) throw new Error(`Routine: ${stored.code}`)
  if (!exercises.ok) throw new Error(`Exercises: ${exercises.code}`)
  const { routine, rows: rowsTyped } = stored.data

  // Group per-set rows by block_id, preserving display_order sort
  const blockMap = new Map<string, RoutineExerciseWithExercise[]>()
  for (const re of rowsTyped) {
    const key = re.block_id ?? re.id  // block_id always set for per-set rows; fallback is safe
    if (!blockMap.has(key)) blockMap.set(key, [])
    blockMap.get(key)!.push(re)
  }

  const initialBlocks = Array.from(blockMap.entries()).map(([blockId, rows], i) => {
    // Split into main (superset_position 0) and secondary (1) rows; pair by set_number
    const mainRows = rows.filter((re) => (re.superset_position ?? 0) === 0)
    const secondaryRows = rows.filter((re) => (re.superset_position ?? 0) === 1)
    const secondaryBySet = new Map(secondaryRows.map((re) => [re.set_number, re]))
    const first = mainRows[0]
    const secFirst = secondaryRows[0]

    return {
      draftId: crypto.randomUUID(),
      blockId,
      classId: first.exercise_class_id ?? first.exercises.class_id,
      className: first.exercises.exercise_classes.name,
      isTimed: first.exercises.exercise_classes.is_timed,
      targetReps: first.target_reps,
      targetSeconds: first.target_seconds ?? null,
      restSeconds: first.rest_seconds ?? null,
      displayOrder: i,
      secondary: secFirst
        ? {
            classId: secFirst.exercise_class_id ?? secFirst.exercises.class_id,
            className: secFirst.exercises.exercise_classes.name,
            isTimed: secFirst.exercises.exercise_classes.is_timed,
            targetReps: secFirst.target_reps,
            targetSeconds: secFirst.target_seconds ?? null,
          }
        : undefined,
      setRows: mainRows.map((re) => {
        const sec = secondaryBySet.get(re.set_number)
        return {
          id: re.id,
          draftId: crypto.randomUUID(),
          exerciseId: re.exercise_id,
          variantLabel: re.exercises.variant,
          ...(sec
            ? {
                secondaryId: sec.id,
                secondaryExerciseId: sec.exercise_id,
                secondaryVariantLabel: sec.exercises.variant,
              }
            : {}),
        }
      }),
    }
  })

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Editar Treino</h1>
      <RoutineForm
        routineId={id}
        allExercises={exercises.data}
        isAdmin={user?.isAdmin ?? false}
        initialData={{ name: routine.name, blocks: initialBlocks, isCircuit: routine.is_circuit, interExerciseRestSeconds: routine.inter_exercise_rest_seconds, roundRestSeconds: routine.round_rest_seconds, circuitRestSeconds: routine.circuit_rest_seconds }}
      />
    </div>
  )
}
