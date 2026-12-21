import { CheckCircle2 } from 'lucide-react'
import type { WorkoutSetWithExercise } from '@/lib/types'

// Exercise preview strip — one chip per class, deduped
export function ExerciseChips({ groups }: { groups: WorkoutSetWithExercise[][] }) {
  if (groups.length === 0) return null

  // Key by each set's own class so a bi-set's secondary gets its own chip
  const classMap = new Map<string, WorkoutSetWithExercise[]>()
  for (const s of groups.flat()) {
    const name = s.routine_exercises?.exercises.exercise_classes.name
    if (!name) continue
    if (!classMap.has(name)) classMap.set(name, [])
    classMap.get(name)!.push(s)
  }

  return (
    <div className="flex flex-wrap gap-2">
      {[...classMap.entries()].map(([className, classSets]) => {
        const allDone = classSets.every(s => s.completed)
        const anyDone = classSets.some(s => s.completed)
        return (
          <span
            key={className}
            className={[
              'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium border transition-colors',
              allDone
                ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-400 dark:border-green-900'
                : anyDone
                ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900'
                : 'bg-muted/50 text-muted-foreground border-transparent',
            ].join(' ')}
          >
            {allDone && <CheckCircle2 className="w-3 h-3" />}
            {className}
          </span>
        )
      })}
    </div>
  )
}
