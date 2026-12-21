'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import type { WorkoutSetWithExercise, WorkoutSessionWithRoutine } from '@/lib/types'
import {
  blockKey,
  groupByBlock,
  groupByRound,
  isBlocked,
  isSecondary,
  nextSet,
  restAfterSet,
} from '@/lib/domain/workout'
import { ExerciseChips } from '@/components/workout/ExerciseChips'
import { SetRow } from '@/components/workout/SetRow'
import { SummaryDialog, type Summary } from '@/components/workout/SummaryDialog'
import { RestTimer, getAudioCtx } from '@/components/workout/timers'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { CheckCircle2 } from 'lucide-react'
import { checkAndUnlockAchievements } from '@/app/actions/achievements'
import { ACHIEVEMENT_DEFS } from '@/lib/achievements'
import { attempt } from '@/lib/result'
import { toastFailure } from '@/lib/toast-failure'

type Props = {
  session: WorkoutSessionWithRoutine
  initialSets: WorkoutSetWithExercise[]
}

function formatDuration(startIso: string, endIso: string): string {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime()
  const totalMinutes = Math.round(ms / 60000)
  if (totalMinutes < 60) return `${totalMinutes} min`
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return m > 0 ? `${h}h ${m}min` : `${h}h`
}

function formatDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}

export default function WorkoutClient({ session, initialSets }: Props) {
  const router = useRouter()
  const [sets, setSets] = useState<WorkoutSetWithExercise[]>(initialSets)
  const [repOverrides, setRepOverrides] = useState<Record<string, string>>({})
  const [weightOverrides, setWeightOverrides] = useState<Record<string, string>>({})
  const [finishing, setFinishing] = useState(false)
  const [summary, setSummary] = useState<Summary | null>(null)

  // Track which sets are "active" (started but not yet completed) and their start time
  const [activeSetTimes, setActiveSetTimes] = useState<Record<string, Date>>({})
  // Rest state: which set was just completed + when rest started + how many seconds
  const [restState, setRestState] = useState<{ afterSetId: string; startedAt: Date; restSeconds: number } | null>(null)

  // Unlock AudioContext on first user interaction (required on iOS)
  useEffect(() => {
    const unlock = () => getAudioCtx()
    window.addEventListener('touchstart', unlock, { once: true })
    window.addEventListener('click', unlock, { once: true })
    return () => {
      window.removeEventListener('touchstart', unlock)
      window.removeEventListener('click', unlock)
    }
  }, [])

  const [weightExpanded, setWeightExpanded] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      Object.entries(
        initialSets.reduce<Record<string, boolean>>((acc, s) => {
          // Key by block_id so the weight toggle is shared across all sets in the same block
          const key = s.routine_exercises?.block_id ?? s.routine_exercise_id
          if (s.weight_kg != null && key) acc[key] = true
          return acc
        }, {})
      )
    )
  )

  function toggleWeight(key: string) {
    setWeightExpanded((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  async function startSet(setId: string) {
    const now = new Date()
    const nowIso = now.toISOString()

    // If rest is active, end it first
    if (restState) {
      const restEndedAt = nowIso
      setSets((prev) =>
        prev.map((s) => s.id === restState.afterSetId ? { ...s, rest_ended_at: restEndedAt } : s)
      )
      await supabase.from('workout_sets').update({ rest_ended_at: restEndedAt }).eq('id', restState.afterSetId)
      setRestState(null)
    }

    setActiveSetTimes((prev) => ({ ...prev, [setId]: now }))
    setSets((prev) => prev.map((s) => s.id === setId ? { ...s, started_at: nowIso } : s))
    await supabase.from('workout_sets').update({ started_at: nowIso }).eq('id', setId)
  }

  async function completeSet(setId: string, targetReps: number) {
    const set = sets.find((s) => s.id === setId)
    if (!set) return
    const isTimed = set?.routine_exercises?.exercises?.exercise_classes?.is_timed
    const activeStart = activeSetTimes[setId]
    const parsed = repOverrides[setId] ? parseInt(repOverrides[setId]) : targetReps
    const actualReps = isTimed && activeStart
      ? Math.max(1, Math.floor((Date.now() - activeStart.getTime()) / 1000))
      : Math.max(1, isNaN(parsed) ? targetReps : parsed)
    const weightStr = weightOverrides[setId]
    const weight_kg = weightStr ? parseFloat(weightStr) || null : null
    const completedAt = new Date().toISOString()

    setActiveSetTimes((prev) => { const next = { ...prev }; delete next[setId]; return next })
    setSets((prev) =>
      prev.map((s) =>
        s.id === setId
          ? { ...s, completed: true, actual_reps: actualReps, weight_kg, completed_at: completedAt }
          : s
      )
    )

    const { error } = await supabase
      .from('workout_sets')
      .update({ completed: true, actual_reps: actualReps, weight_kg, completed_at: completedAt })
      .eq('id', setId)

    if (error) {
      setSets((prev) =>
        prev.map((s) =>
          s.id === setId ? { ...s, completed: false, actual_reps: null, weight_kg: null, completed_at: null } : s
        )
      )
      toast.error('Não foi possível registrar a série. Tente novamente.')
      return
    }

    // Start the rest timer, if the rules call for one after this set.
    const rest = restAfterSet(sets, setId, session.routines)
    if (rest) setRestState({ afterSetId: setId, startedAt: new Date(), restSeconds: rest.seconds })
  }

  async function endRest(afterSetId: string) {
    const now = new Date()
    const nowIso = now.toISOString()

    setRestState(null)
    setSets((prev) =>
      prev.map((s) => s.id === afterSetId ? { ...s, rest_ended_at: nowIso } : s)
    )
    await supabase.from('workout_sets').update({ rest_ended_at: nowIso }).eq('id', afterSetId)

    // Auto-start the next set
    const next = nextSet(sets, afterSetId, isCircuit)
    if (!next) return

    setActiveSetTimes((prev) => ({ ...prev, [next.id]: now }))
    setSets((prev) => prev.map((s) => s.id === next.id ? { ...s, started_at: nowIso } : s))
    await supabase.from('workout_sets').update({ started_at: nowIso }).eq('id', next.id)
  }

  async function finishWorkout() {
    setFinishing(true)
    const completedAt = new Date().toISOString()
    const { error } = await supabase
      .from('workout_sessions')
      .update({ completed_at: completedAt })
      .eq('id', session.id)
    if (error) {
      setFinishing(false)
      toast.error('Não foi possível finalizar o treino. Tente novamente.')
      return
    }

    const { data: period } = await supabase
      .from('routine_periods')
      .select('*')
      .eq('routine_id', session.routine_id)
      .is('completed_at', null)
      .maybeSingle()

    if (period) {
      const { count } = await supabase
        .from('workout_sessions')
        .select('*', { count: 'exact', head: true })
        .eq('routine_id', session.routine_id)
        .not('completed_at', 'is', null)
        .gte('completed_at', period.started_at)

      if (count !== null && count >= period.target_sessions) {
        await supabase
          .from('routine_periods')
          .update({ completed_at: completedAt })
          .eq('id', period.id)
        toast.success(`Ciclo concluído! ${period.target_sessions} treinos completados.`)
      }
    }

    const completedSets = sets.filter((s) => s.completed)

    // Calculate total active set time (sum of completed_at - started_at)
    let totalActiveMs = 0
    for (const s of completedSets) {
      if (s.started_at && s.completed_at) {
        totalActiveMs += new Date(s.completed_at).getTime() - new Date(s.started_at).getTime()
      }
    }
    const activeTime = totalActiveMs > 0 ? formatDuration(
      new Date(Date.now() - totalActiveMs).toISOString(),
      new Date().toISOString()
    ) : null

    const firstStartedAt = completedSets.reduce<string | null>(
      (min, s) => (s.started_at && (min === null || s.started_at < min) ? s.started_at : min),
      null,
    )

    setSummary({
      setsCompleted: completedSets.length,
      totalReps: completedSets.reduce((acc, s) => acc + (s.actual_reps ?? 0), 0),
      duration: formatDuration(firstStartedAt ?? session.created_at, completedAt),
      activeTime,
    })
    setFinishing(false)

    // The workout is already saved. The check reads the whole history, so a later one
    // picks up anything missed here.
    const checkAchievements = async () => {
      const unlocked = await attempt(checkAndUnlockAchievements())
      if (!unlocked.ok) {
        toastFailure('As conquistas serão verificadas no próximo treino', unlocked.code, {
          retry: () => void checkAchievements(),
        })
        return
      }
      for (const { achievement_key, metadata } of unlocked.data) {
        const def = ACHIEVEMENT_DEFS[achievement_key]
        toast.success(`Conquista desbloqueada: ${def.title}`, {
          description: def.description(metadata),
          duration: 6000,
        })
      }
    }
    await checkAchievements()
  }

  const isCircuit = !!session.routines?.is_circuit

  const completedCount = sets.filter((s) => s.completed).length
  const totalCount = sets.length
  const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0
  const allDone = completedCount === totalCount && totalCount > 0

  // One group per block; circuits are shown per round instead.
  const exerciseGroups = groupByBlock(sets)
  const totalExercises = exerciseGroups.length
  const totalPlannedSets = sets.length
  const rounds = isCircuit ? groupByRound(sets) : []
  const totalRounds = rounds.length
  const activeSetIds = Object.keys(activeSetTimes)

  function renderSet(set: WorkoutSetWithExercise, group: WorkoutSetWithExercise[], weightKey: string, biset = false) {
    return (
      <div key={set.id}>
        <SetRow
          set={set}
          circuit={isCircuit}
          biset={biset}
          activeStart={activeSetTimes[set.id]}
          blocked={isBlocked(set, group, activeSetIds)}
          weightOpen={!!weightExpanded[weightKey]}
          onToggleWeight={() => toggleWeight(weightKey)}
          weightValue={weightOverrides[set.id]}
          onWeightChange={(val) => setWeightOverrides((prev) => ({ ...prev, [set.id]: val }))}
          repValue={repOverrides[set.id]}
          onRepChange={(val) => setRepOverrides((prev) => ({ ...prev, [set.id]: val }))}
          onStart={() => startSet(set.id)}
          onComplete={() => completeSet(set.id, set.target_reps)}
        />

        {/* Rest timer row shown after a completed set */}
        {restState?.afterSetId === set.id && (
          <RestTimer
            restSeconds={restState.restSeconds}
            startedAt={restState.startedAt}
            onEnd={() => endRest(set.id)}
          />
        )}
      </div>
    )
  }

  return (
    <>
      <div className="space-y-6">
        {/* Header */}
        <div className="space-y-3">
          <div>
            <p className="text-xs font-semibold text-primary uppercase tracking-widest mb-1">
              Treino em andamento
            </p>
            <h1 className="text-3xl font-bold tracking-tight">{session.routines?.name}</h1>
            <p className="text-sm text-muted-foreground mt-1 capitalize">
              {formatDate(session.date)} · {totalExercises} exercício{totalExercises !== 1 ? 's' : ''} · {isCircuit ? `${totalRounds} rodada${totalRounds !== 1 ? 's' : ''}` : `${totalPlannedSets} série${totalPlannedSets !== 1 ? 's' : ''}`}
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Progresso</span>
              <span className="font-semibold tabular-nums">{completedCount} / {totalCount} séries</span>
            </div>
            <Progress value={progress} className="h-2.5" />
          </div>
        </div>

        <ExerciseChips groups={exerciseGroups} />

        {/* Exercise / round groups */}
        {isCircuit ? (
          // ── Circuit mode: one card per round, one row per exercise ──────────
          rounds.map(({ round, sets: roundSets }) => {
            const roundDone = roundSets.every((s) => s.completed)

            return (
              <div
                key={round}
                className={[
                  'rounded-xl border bg-card card-elevated overflow-hidden transition-all',
                  roundDone ? 'border-green-300' : '',
                ].join(' ')}
              >
                <div className={['px-4 py-3 border-b flex items-center justify-between', roundDone ? 'bg-green-50 dark:bg-green-950/30' : 'bg-card'].join(' ')}>
                  <p className="font-semibold">Rodada {round} / {totalRounds}</p>
                  {roundDone && <CheckCircle2 className="w-5 h-5 text-green-500" />}
                </div>

                <div className="divide-y divide-border">
                  {roundSets.map((set) => renderSet(set, roundSets, set.routine_exercise_id ?? 'unknown'))}
                </div>
              </div>
            )
          })
        ) : (
          // ── Standard mode: one card per block, sets inside ──────────────────
          exerciseGroups.map((exerciseSets) => {
            const exercise = exerciseSets[0].routine_exercises.exercises
            const groupDone = exerciseSets.every((s) => s.completed)
            const key = blockKey(exerciseSets[0])
            // Header shows the class name; each set row shows its own variant
            const className = exercise.exercise_classes.name
            // Bi-set: block has paired secondary rows (superset_position 1)
            const isBiset = exerciseSets.some(isSecondary)

            return (
              <div
                key={key}
                className={[
                  'rounded-xl border bg-card card-elevated overflow-hidden transition-all',
                  groupDone ? 'border-green-300' : '',
                ].join(' ')}
              >
                <div className={['px-4 py-3 border-b flex items-center justify-between', groupDone ? 'bg-green-50 dark:bg-green-950/30' : 'bg-card'].join(' ')}>
                  <p className="font-semibold text-base">{className}</p>
                  <div className="flex items-center gap-2 shrink-0">
                    {!groupDone && (
                      <button
                        onClick={() => toggleWeight(key)}
                        className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {weightExpanded[key] ? '− carga' : '＋ carga'}
                      </button>
                    )}
                    {groupDone && <CheckCircle2 className="w-5 h-5 text-green-500" />}
                  </div>
                </div>

                <div className="divide-y divide-border">
                  {exerciseSets.map((set) => renderSet(set, exerciseSets, key, isBiset))}
                </div>
              </div>
            )
          })
        )}

        {/* Finish button */}
        {totalCount > 0 && (
          <Button
            className={[
              'w-full h-12 text-base font-semibold rounded-xl transition-all',
              allDone
                ? 'bg-primary hover:bg-primary/90 text-white shadow-md'
                : 'bg-muted text-muted-foreground hover:bg-muted/80',
            ].join(' ')}
            onClick={finishWorkout}
            disabled={finishing}
          >
            {finishing ? 'Finalizando…' : 'Finalizar treino'}
          </Button>
        )}
      </div>

      <SummaryDialog summary={summary} onClose={() => router.push('/')} />
    </>
  )
}
