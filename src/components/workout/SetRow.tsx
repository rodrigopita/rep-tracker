import { CheckCircle2, Circle, CloudOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { isSecondary } from '@/lib/domain/workout'
import { exerciseLabel, setUnit } from '@/lib/types'
import type { WorkoutSetWithExercise } from '@/lib/types'
import { SetTimer, TimedSetCountdown, formatSeconds } from '@/components/workout/timers'

// A typo beyond what the server accepts would leave a set that can never be saved.
const MAX_INPUT = 9999

type Props = {
  set: WorkoutSetWithExercise
  /** Circuit rows name the exercise and carry their own weight toggle. */
  circuit: boolean
  biset: boolean
  /** Start time while the set is active. */
  activeStart: Date | undefined
  blocked: boolean
  /** The set is done on screen but the server does not have it. */
  unsaved: boolean
  weightOpen: boolean
  onToggleWeight: () => void
  weightValue: string | undefined
  onWeightChange: (value: string) => void
  repValue: string | undefined
  onRepChange: (value: string) => void
  onStart: () => void
  onComplete: () => void
}

export function SetRow({
  set,
  circuit,
  biset,
  activeStart,
  blocked,
  unsaved,
  weightOpen,
  onToggleWeight,
  weightValue,
  onWeightChange,
  repValue,
  onRepChange,
  onStart,
  onComplete,
}: Props) {
  const exercise = set.routine_exercises?.exercises
  const isTimed = !!exercise?.exercise_classes.is_timed
  const targetSeconds = set.routine_exercises?.target_seconds ?? 30
  const isActive = !!activeStart

  const handleRowAction = () => {
    if (blocked || set.completed) return
    if (isActive) onComplete()
    else onStart()
  }

  function exerciseName() {
    if (!exercise) {
      return <span className="text-sm font-medium text-muted-foreground flex-1 min-w-0 truncate">Exercício removido</span>
    }
    if (circuit) {
      const [className, variant] = exerciseLabel(exercise).split(' — ')
      return (
        <div className="flex-1 min-w-0">
          <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold truncate">{className}</p>
          <p className={['text-sm font-medium truncate', set.completed ? 'text-muted-foreground' : ''].join(' ')}>{variant ?? className}</p>
        </div>
      )
    }
    if (biset) {
      return (
        <div className="flex items-center gap-1.5 flex-shrink-0 max-w-[150px] min-w-0">
          {isSecondary(set) && <span className="text-sm font-semibold text-muted-foreground shrink-0">+</span>}
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground truncate leading-tight">{exercise.exercise_classes.name}</p>
            <p className={['text-sm font-medium truncate leading-tight', set.completed ? 'text-muted-foreground' : ''].join(' ')}>{exercise.variant}</p>
          </div>
        </div>
      )
    }
    return (
      <span className={['text-sm font-medium flex-shrink-0 max-w-[120px] truncate', set.completed ? 'text-muted-foreground' : ''].join(' ')}>
        {exercise.variant}
      </span>
    )
  }

  return (
    <div
      onClick={handleRowAction}
      className={[
        'flex items-center gap-2 px-3 py-3 transition-colors sm:gap-3 sm:px-4',
        set.completed ? 'bg-green-50/60 dark:bg-green-950/20'
          : isActive ? 'bg-primary/5'
          : 'bg-card',
        !blocked && !set.completed ? 'cursor-pointer' : '',
      ].join(' ')}>
      <button
        disabled={blocked || set.completed}
        onClick={(e) => { e.stopPropagation(); handleRowAction() }}
        className={[
          'shrink-0 transition-transform active:scale-90',
          blocked ? 'opacity-30 cursor-not-allowed' : '',
        ].join(' ')}
        aria-label={isActive ? 'Completar série' : 'Iniciar série'}
      >
        {set.completed ? (
          <CheckCircle2 className="w-6 h-6 text-green-500" />
        ) : isActive ? (
          <CheckCircle2 className="w-6 h-6 text-primary" />
        ) : (
          <Circle className="w-6 h-6 text-muted-foreground/30" />
        )}
      </button>

      {exerciseName()}

      {/* Weight toggle (circuit) + input */}
      {circuit && !set.completed && (
        <button
          onClick={(e) => { e.stopPropagation(); onToggleWeight() }}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          {weightOpen ? '− kg' : '＋ kg'}
        </button>
      )}
      {weightOpen && (
        <>
          <Input
            type="number"
            placeholder="kg"
            value={weightValue ?? (set.weight_kg != null ? String(set.weight_kg) : '')}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const val = e.target.value
              if (val === '' || (parseFloat(val) >= 0 && parseFloat(val) <= MAX_INPUT)) onWeightChange(val)
            }}
            disabled={set.completed}
            className={[
              'w-14 h-9 text-center font-semibold tabular-nums shrink-0 sm:w-16',
              set.completed ? 'text-muted-foreground' : '',
            ].join(' ')}
          />
          <span className={circuit ? 'text-xs text-muted-foreground shrink-0' : 'text-xs text-muted-foreground shrink-0 sm:text-sm'}>kg</span>
        </>
      )}

      {isTimed ? (
        // Timed exercise: show countdown while active, elapsed when done, target when pending
        <div className={circuit ? 'flex items-center gap-1.5' : 'flex items-center gap-1.5 ml-1'}>
          {activeStart ? (
            <TimedSetCountdown
              targetSeconds={targetSeconds}
              startedAt={activeStart}
            />
          ) : set.completed ? (
            <span className="text-sm font-mono font-semibold tabular-nums text-muted-foreground">
              {formatSeconds(set.actual_reps ?? 0)}
            </span>
          ) : (
            <span className="text-sm font-mono tabular-nums text-muted-foreground">
              {formatSeconds(targetSeconds)}
            </span>
          )}
        </div>
      ) : (
        <>
          <Input
            type="number"
            placeholder={String(set.target_reps)}
            value={repValue ?? (set.actual_reps != null ? String(set.actual_reps) : '')}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const val = e.target.value
              if (val === '' || (parseInt(val) >= 1 && parseInt(val) <= MAX_INPUT)) onRepChange(val)
            }}
            disabled={set.completed}
            className={[
              'w-14 h-9 text-center font-semibold tabular-nums shrink-0 sm:w-16',
              set.completed ? 'text-muted-foreground line-through' : '',
            ].join(' ')}
          />
          <span className="text-sm text-muted-foreground shrink-0">{setUnit(false)}</span>
        </>
      )}

      {unsaved && (
        <CloudOff role="img" aria-label="Série não salva" className="w-4 h-4 shrink-0 text-destructive" />
      )}

      {/* Live timer while active; final elapsed time after completion (rep-based only) */}
      {!isTimed && (
        <span className="ml-auto">
          {activeStart ? (
            <SetTimer startedAt={activeStart} />
          ) : set.completed && set.started_at && set.completed_at ? (
            <span className="text-xs font-mono text-muted-foreground tabular-nums">
              {formatSeconds(Math.floor((new Date(set.completed_at).getTime() - new Date(set.started_at).getTime()) / 1000))}
            </span>
          ) : null}
        </span>
      )}
    </div>
  )
}
