'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { setRoutineArchived } from '@/app/actions/routines'
import { attempt } from '@/lib/result'
import { toastFailure } from '@/lib/toast-failure'
import type { Routine } from '@/lib/types'
import { routineMode } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Pencil, Archive, RotateCcw, ChevronDown, Plus, Table2 } from 'lucide-react'

type Props = {
  routines: Routine[]
  archivedRoutines: Routine[]
}

export default function RoutinesClient({ routines: initial, archivedRoutines: initialArchived }: Props) {
  const router = useRouter()
  const [routines, setRoutines] = useState<Routine[]>(initial)
  const [archived, setArchived] = useState<Routine[]>(initialArchived)
  const [showArchived, setShowArchived] = useState(false)

  // Both change the screen at once and put the routine back where it was if saving fails.
  // They move only this routine, so another change in flight isn't undone with it.
  const withRoutine = (list: Routine[], routine: Routine) => [
    ...list.filter((r) => r.id !== routine.id),
    routine,
  ]
  const byCreation = (list: Routine[]) =>
    list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  const byArchival = (list: Routine[]) =>
    list.sort((a, b) => b.archived_at!.localeCompare(a.archived_at!))

  function showAsArchived(routine: Routine) {
    setRoutines((prev) => prev.filter((r) => r.id !== routine.id))
    setArchived((prev) => byArchival(withRoutine(prev, routine)))
  }

  function showAsActive(routine: Routine) {
    setArchived((prev) => prev.filter((r) => r.id !== routine.id))
    setRoutines((prev) => byCreation(withRoutine(prev, { ...routine, archived_at: null })))
  }

  async function archiveRoutine(routine: Routine) {
    showAsArchived({ ...routine, archived_at: new Date().toISOString() })
    const result = await attempt(setRoutineArchived(routine.id, true))
    if (!result.ok) {
      showAsActive(routine)
      toastFailure('Não foi possível arquivar o treino.', result.code, {
        retry: () => void archiveRoutine(routine),
      })
    }
  }

  async function unarchiveRoutine(routine: Routine) {
    showAsActive(routine)
    const result = await attempt(setRoutineArchived(routine.id, false))
    if (!result.ok) {
      showAsArchived(routine)
      toastFailure('Não foi possível restaurar o treino.', result.code, {
        retry: () => void unarchiveRoutine(routine),
      })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Treinos</h1>
        <div className="flex items-center gap-2 shrink-0">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => router.push('/routines/tables')}>
            <Table2 className="w-3.5 h-3.5" />
            Tabelas
          </Button>
          <Button size="sm" className="gap-1.5" onClick={() => router.push('/routines/new')}>
            <Plus className="w-3.5 h-3.5" />
            Novo treino
          </Button>
        </div>
      </div>

      {routines.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">Nenhum treino ainda.</p>
          <Button size="sm" className="mt-3" onClick={() => router.push('/routines/new')}>
            Criar primeiro treino
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {routines.map((routine) => (
            <div
              key={routine.id}
              className="rounded-xl border bg-card card-elevated px-4 py-3.5 flex items-center gap-3"
            >
              <div className="flex-1 min-w-0">
                <p className="font-semibold truncate">{routine.name}</p>
                <p className="text-xs font-medium text-muted-foreground mt-0.5">
                  {routineMode(routine.is_circuit)}
                </p>
              </div>
              <div className="flex gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                  onClick={() => router.push(`/routines/${routine.id}/edit`)}
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-amber-500"
                  onClick={() => void archiveRoutine(routine)}
                  title="Arquivar treino"
                >
                  <Archive className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {archived.length > 0 && (
        <div className="space-y-2">
          <button
            onClick={() => setShowArchived((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-widest hover:text-foreground transition-colors"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showArchived ? 'rotate-180' : ''}`} />
            Arquivados ({archived.length})
          </button>
          {showArchived && (
            <div className="space-y-2">
              {archived.map((routine) => (
                <div
                  key={routine.id}
                  className="rounded-xl border bg-card px-4 py-3.5 flex items-center gap-3 opacity-60"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold truncate">{routine.name}</p>
                    <p className="text-xs font-medium text-muted-foreground mt-0.5">
                      {routineMode(routine.is_circuit)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={() => void unarchiveRoutine(routine)}
                    title="Restaurar treino"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
