// Dashboard and table numbers over a history snapshot. No I/O: callers fetch,
// these compute.
import { addDays, startOfWeek, today } from './clock'

export type TimedSet = {
  started_at: string | null
  completed_at: string | null
}

export type SessionSet = TimedSet & { session_id: string }

export type TrainedSet = { exercise_id: string | null }

export type CatalogExercise = { id: string; class_id: string }

export type FinishedSession = {
  routine_id: string
  completed_at: string | null
}

const ms = (instant: string) => new Date(instant).getTime()

const mean = (values: number[]) =>
  values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null

function groupBySession<T extends { session_id: string }>(sets: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const set of sets) {
    const group = groups.get(set.session_id)
    if (group) group.push(set)
    else groups.set(set.session_id, [set])
  }
  return [...groups.values()]
}

/**
 * The one definition of how long a session took: first set started_at to last
 * set completed_at. Only finished sets count. Null when that can't be measured.
 */
export function sessionDurationMs(sets: TimedSet[]): number | null {
  let first = Infinity
  let last = -Infinity
  for (const { started_at, completed_at } of sets) {
    if (!completed_at) continue
    if (started_at) first = Math.min(first, ms(started_at))
    last = Math.max(last, ms(completed_at))
  }
  return first < last ? last - first : null
}

/** Mean session duration in whole minutes, over the sessions that have one. */
export function averageDurationMin(sessions: { id: string }[], sets: SessionSet[]): number | null {
  const ids = new Set(sessions.map((s) => s.id))
  const durations = groupBySession(sets.filter((s) => ids.has(s.session_id)))
    .map(sessionDurationMs)
    .filter((d) => d !== null)
  const average = mean(durations)
  return average === null ? null : Math.round(average / 60000)
}

/** Mean time spent inside sets per session, in whole minutes. */
export function averageActiveMin(sets: SessionSet[]): number | null {
  const totals = groupBySession(sets)
    .map((group) =>
      group.reduce(
        (sum, s) => (s.started_at && s.completed_at ? sum + ms(s.completed_at) - ms(s.started_at) : sum),
        0,
      ),
    )
    .filter((total) => total > 0)
  const average = mean(totals)
  return average === null ? null : Math.round(average / 60000)
}

function countBy<T>(items: T[], key: (item: T) => string | null | undefined): [string, number][] {
  const counts = new Map<string, number>()
  for (const item of items) {
    const k = key(item)
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  // Stable sort: a tie goes to whichever appeared first.
  return [...counts].sort((a, b) => b[1] - a[1])
}

/** The exercise with the most completed sets. */
export function mostTrainedExerciseId(sets: TrainedSet[]): string | null {
  return countBy(sets, (s) => s.exercise_id)[0]?.[0] ?? null
}

/** Exercise classes ranked by completed sets. */
export function topClasses(
  sets: TrainedSet[],
  exercises: CatalogExercise[],
  limit = 6,
): { class_id: string; count: number }[] {
  const classOf = new Map(exercises.map((e) => [e.id, e.class_id]))
  return countBy(sets, (s) => (s.exercise_id ? classOf.get(s.exercise_id) : null))
    .slice(0, limit)
    .map(([class_id, count]) => ({ class_id, count }))
}

/** Sessions of the period's routine finished since the period started. */
export function periodCompletedCount(
  sessions: FinishedSession[],
  period: { routine_id: string; started_at: string },
): number {
  return sessions.filter(
    (s) => s.routine_id === period.routine_id && s.completed_at != null && s.completed_at >= period.started_at,
  ).length
}

/** Sessions per Sunday-to-Saturday week, oldest first, ending with this week. */
export function weeklyBuckets(
  sessions: { date: string }[],
  now: Date = new Date(),
  weeks = 12,
): { weekStart: string; count: number }[] {
  const thisSunday = startOfWeek(today(now))
  return Array.from({ length: weeks }, (_, i) => {
    const weekStart = addDays(thisSunday, (i - weeks + 1) * 7)
    const next = addDays(weekStart, 7)
    return { weekStart, count: sessions.filter((s) => s.date >= weekStart && s.date < next).length }
  })
}

/** The seven days of the current week, Sunday first. */
export function currentWeek(
  sessions: { date: string }[],
  now: Date = new Date(),
): { date: string; hasSession: boolean; isToday: boolean }[] {
  const todayDate = today(now)
  const sunday = startOfWeek(todayDate)
  const trained = new Set(sessions.map((s) => s.date))
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(sunday, i)
    return { date, hasSession: trained.has(date), isToday: date === todayDate }
  })
}

/** Reps times load. Timed values are seconds, so they add no volume. */
export function volume(values: number[], weights: (number | null)[], isTimed: boolean): number {
  if (isTimed) return 0
  return values.reduce((sum, reps, i) => sum + reps * (weights[i] ?? 0), 0)
}
