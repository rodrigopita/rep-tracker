'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { getStartPlan, startSession as createSession } from '@/app/actions/sessions'
import { attempt } from '@/lib/result'
import { toastFailure } from '@/lib/toast-failure'
import { today } from '@/lib/domain/clock'
import type { Routine, RoutinePeriod, WorkoutSession } from '@/lib/types'
import { routineMode } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ChevronRight, Play, Plus } from 'lucide-react'

type Props = {
  routines: Routine[]
  activeSessions: WorkoutSession[]
  periods: RoutinePeriod[]
  sessionCounts: Record<string, number>
}

function getGreeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Bom dia'
  if (h < 18) return 'Boa tarde'
  return 'Boa noite'
}

const noSubscribe = () => () => {}

export default function HomeClient({ routines, activeSessions, periods, sessionCounts }: Props) {
  const router = useRouter()
  const [starting, setStarting] = useState<string | null>(null)
  // The hour is the phone's, which the server render cannot know.
  const greeting = useSyncExternalStore(noSubscribe, getGreeting, () => 'Olá')
  // Ids of starts not yet confirmed: a retry after a lost response reuses them.
  const attempts = useRef(new Map<string, { sessionId: string; sets: Map<string, string> }>())

  async function startSession(routineId: string) {
    setStarting(routineId)

    const failed = (code: Parameters<typeof toastFailure>[1]) => {
      setStarting(null)
      toastFailure('Não foi possível iniciar o treino.', code, {
        retry: () => void startSession(routineId),
        conflict: 'O treino mudou. Toque em Iniciar de novo.',
      })
    }

    const plan = await attempt(getStartPlan(routineId))
    if (!plan.ok) return failed(plan.code)

    const ids = attempts.current.get(routineId) ?? { sessionId: crypto.randomUUID(), sets: new Map() }
    attempts.current.set(routineId, ids)
    const sets = plan.data.routineExerciseIds.map((routineExerciseId) => {
      const id = ids.sets.get(routineExerciseId) ?? crypto.randomUUID()
      ids.sets.set(routineExerciseId, id)
      return { id, routineExerciseId }
    })

    const result = await attempt(
      createSession({ sessionId: ids.sessionId, routineId, date: today(), sets }),
    )
    if (!result.ok) {
      // New ids next time, unless the call may have gone through.
      if (result.code !== 'unavailable') attempts.current.delete(routineId)
      if (result.code === 'conflict') router.refresh()
      return failed(result.code)
    }

    attempts.current.delete(routineId)
    router.push(`/workout/${result.data.id}`)
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{greeting}</h1>
        <p className="text-muted-foreground mt-1">Escolha um treino para começar</p>
      </div>

      {activeSessions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Retomar</h2>
          {activeSessions.map((session) => {
            const routine = routines.find((r) => r.id === session.routine_id)
            return (
              <button
                key={session.id}
                onClick={() => router.push(`/workout/${session.id}`)}
                className="w-full text-left rounded-xl border bg-card card-elevated px-4 py-4 flex items-center justify-between gap-3 hover:bg-accent/40 transition-colors"
              >
                <div>
                  <p className="font-semibold">{routine?.name ?? 'Treino'}</p>
                  <p className="text-sm text-muted-foreground mt-0.5">{session.date}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge variant="secondary" className="bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:border-amber-900">Em andamento</Badge>
                  <ChevronRight className="w-4 h-4 text-muted-foreground" />
                </div>
              </button>
            )
          })}
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Treinos</h2>
          <button
            onClick={() => router.push('/routines/new')}
            className="flex items-center gap-1 text-xs text-primary font-medium hover:opacity-80 transition-opacity"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo treino
          </button>
        </div>

        {routines.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
            <p className="text-muted-foreground text-sm">Nenhuma rotina ainda.</p>
            <Button
              size="sm"
              className="mt-3"
              onClick={() => router.push('/routines/new')}
            >
              Criar primeiro treino
            </Button>
          </div>
        ) : (
          routines.map((routine) => {
            const period = periods.find((p) => p.routine_id === routine.id)
            const done = period ? (sessionCounts[routine.id] ?? 0) : 0
            const pct = period ? Math.min((done / period.target_sessions) * 100, 100) : null
            return (
              <div
                key={routine.id}
                className="rounded-xl border bg-card card-elevated px-4 py-4 flex items-center justify-between gap-3"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-semibold truncate">{routine.name}</p>
                  <p className="text-xs font-medium text-muted-foreground mt-0.5">
                    {routineMode(routine.is_circuit)}
                  </p>
                  {period && (
                    <div className="mt-1.5 space-y-1">
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {done} / {period.target_sessions} treinos
                      </p>
                    </div>
                  )}
                </div>
                <Button
                  size="sm"
                  className="shrink-0 gap-1.5"
                  onClick={() => startSession(routine.id)}
                  disabled={starting === routine.id}
                >
                  <Play className="w-3.5 h-3.5" />
                  {starting === routine.id ? 'Iniciando…' : 'Iniciar'}
                </Button>
              </div>
            )
          })
        )}
      </section>
    </div>
  )
}
