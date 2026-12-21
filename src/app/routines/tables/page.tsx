import { sessionDurationMs } from '@/lib/domain/stats'
import { readTables } from '@/lib/services/reads/tables'
import { getSessionUser } from '@/lib/session'
import RoutineTablesClient, { type RoutineTable, type ExerciseRow, type SessionCol, type GridCell } from '@/components/RoutineTablesClient'

export default async function TablesPage() {
  const read = await readTables(await getSessionUser())
  // Shows error.tsx. Signed-out visitors never get here: the middleware redirects them.
  if (!read.ok) throw new Error(`Tables: ${read.code}`)

  const tables: RoutineTable[] = []
  for (const routine of read.data) {
    let hasWeight = false

    // Row registry: one row per exercise block instance (block_id + superset_position),
    // stable across sessions. Tracks order, class, variant(s), timed flag.
    const rowMeta = new Map<
      string,
      { className: string; variants: Set<string>; isTimed: boolean; order: number; supersetPosition: number }
    >()

    // cells[rowKey][sessionId] = GridCell
    const cells: Record<string, Record<string, GridCell>> = {}
    const sessionCols: SessionCol[] = []

    for (const session of routine.sessions) {
      // group this session's sets by row key
      const bySet = new Map<string, { setNumber: number; value: number; weight: number | null; dur: number | null }[]>()
      for (const set of session.sets) {
        const re = set.exercise
        if (!re) continue
        const pos = re.superset_position
        const blockId = re.block_id ?? set.routine_exercise_id ?? 'unknown'
        const rowKey = `${blockId}:${pos}`
        const isTimed = re.isTimed
        if (set.weight_kg != null) hasWeight = true

        const meta = rowMeta.get(rowKey)
        if (!meta) {
          rowMeta.set(rowKey, {
            className: re.className,
            variants: new Set([re.variant]),
            isTimed,
            order: re.display_order * 10 + pos,
            supersetPosition: pos,
          })
        } else {
          meta.variants.add(re.variant)
        }

        const value = set.actual_reps ?? 0 // reps (rep-based) or seconds (timed)
        const dur = isTimed
          ? set.actual_reps
          : set.started_at && set.completed_at
            ? Math.max(0, Math.round((new Date(set.completed_at).getTime() - new Date(set.started_at).getTime()) / 1000))
            : null
        if (!bySet.has(rowKey)) bySet.set(rowKey, [])
        bySet.get(rowKey)!.push({ setNumber: set.set_number, value, weight: set.weight_kg, dur })
      }

      for (const [rowKey, list] of bySet) {
        list.sort((a, b) => a.setNumber - b.setNumber)
        if (!cells[rowKey]) cells[rowKey] = {}
        cells[rowKey][session.id] = {
          isTimed: rowMeta.get(rowKey)!.isTimed,
          values: list.map((x) => x.value),
          weights: list.map((x) => x.weight),
          durs: list.map((x) => x.dur),
        }
      }

      const durationMs = sessionDurationMs(session.sets)
      const durationSec = durationMs === null ? null : Math.round(durationMs / 1000)
      sessionCols.push({ sessionId: session.id, date: session.date, durationSec })
    }

    const rows: ExerciseRow[] = [...rowMeta.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([key, m]) => ({
        key,
        className: m.className,
        variant: m.variants.size === 1 ? [...m.variants][0] : '',
        isTimed: m.isTimed,
        isSecondary: m.supersetPosition === 1,
      }))

    tables.push({
      routineId: routine.id,
      name: routine.name,
      archived: routine.archived_at != null,
      hasWeight,
      rows,
      sessions: sessionCols,
      cells,
    })
  }

  return <RoutineTablesClient tables={tables} />
}
