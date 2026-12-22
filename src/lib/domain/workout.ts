// Order, locking and rest rules of a workout. Standard ("Padrão") routines play
// block by block; circuit ("Circuito") routines play round by round.

/** The exercise a set was planned from. */
export type PlannedExercise = {
  /** Null or absent on legacy rows, which group by routine exercise instead. */
  block_id?: string | null
  display_order: number
  /** Bi-set: 0 is the main exercise, 1 the secondary. */
  superset_position?: number | null
  rest_seconds: number | null
}

export type PlannedSet = {
  id: string
  set_number: number
  completed: boolean
  routine_exercise_id: string | null
  /** Null when the routine exercise no longer exists. */
  routine_exercises: PlannedExercise | null
}

export type RoutineRules = {
  is_circuit: boolean
  inter_exercise_rest_seconds: number | null
  round_rest_seconds: number | null
  circuit_rest_seconds: number | null
}

/**
 * `set` and `exercise` come from standard routines (inside a block and after its
 * last set), `circuit` and `round` from circuits (inside a round and after it).
 */
export type Rest = { kind: 'set' | 'exercise' | 'circuit' | 'round'; seconds: number }

// A set that lost its routine exercise sorts after everything else.
const order = (s: PlannedSet) => s.routine_exercises?.display_order ?? Number.MAX_SAFE_INTEGER
const position = (s: PlannedSet) => s.routine_exercises?.superset_position ?? 0
const rank = (s: PlannedSet) => s.set_number * 1000 + position(s)

/** Identifies the block of a set. */
export function blockKey(set: PlannedSet): string {
  return set.routine_exercises?.block_id ?? set.routine_exercise_id ?? 'unknown'
}

export function isSecondary(set: PlannedSet): boolean {
  return position(set) === 1
}

function groupBy<K, T>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const group = groups.get(key(item))
    if (group) group.push(item)
    else groups.set(key(item), [item])
  }
  return groups
}

/** Blocks by display order; inside one, by set number with main before secondary. */
export function groupByBlock<T extends PlannedSet>(sets: readonly T[]): T[][] {
  return [...groupBy(sets, blockKey).values()]
    .map((block) => block.sort((a, b) => a.set_number - b.set_number || position(a) - position(b)))
    .sort((a, b) => order(a[0]) - order(b[0]))
}

/** Rounds by set number; inside one, by display order. */
export function groupByRound<T extends PlannedSet>(sets: readonly T[]): { round: number; sets: T[] }[] {
  return [...groupBy(sets, (s) => s.set_number)]
    .map(([round, roundSets]) => ({ round, sets: roundSets.sort((a, b) => order(a) - order(b)) }))
    .sort((a, b) => a.round - b.round)
}

/** Every set of the workout in the order it is meant to be done. */
export function playOrder<T extends PlannedSet>(sets: readonly T[], isCircuit: boolean): T[] {
  return isCircuit ? groupByRound(sets).flatMap((r) => r.sets) : groupByBlock(sets).flat()
}

/**
 * The set that starts when the rest after `afterSetId` ends. It only looks
 * forward, so sets skipped earlier in the workout are never returned.
 */
export function nextSet<T extends PlannedSet>(sets: readonly T[], afterSetId: string, isCircuit: boolean): T | null {
  const after = sets.find((s) => s.id === afterSetId)
  if (!after) return null
  const pending = sets.filter((s) => !s.completed)

  if (isCircuit) {
    return (
      pending
        .filter((s) => s.set_number === after.set_number && order(s) > order(after))
        .sort((a, b) => order(a) - order(b))[0] ??
      pending
        .filter((s) => s.set_number > after.set_number)
        .sort((a, b) => a.set_number - b.set_number || order(a) - order(b))[0] ??
      null
    )
  }

  return (
    pending
      .filter((s) => blockKey(s) === blockKey(after) && rank(s) > rank(after))
      .sort((a, b) => rank(a) - rank(b))[0] ??
    pending
      .filter((s) => order(s) > order(after))
      .sort((a, b) => order(a) - order(b) || rank(a) - rank(b))[0] ??
    null
  )
}

/**
 * Whether a set cannot be started now. `group` is the block or round that holds
 * the set, in play order; `activeSetIds` are the sets started and not completed.
 */
export function isBlocked(set: PlannedSet, group: readonly PlannedSet[], activeSetIds: readonly string[]): boolean {
  if (set.completed || activeSetIds.includes(set.id)) return false
  if (activeSetIds.length > 0) return true
  return group.slice(0, group.findIndex((s) => s.id === set.id)).some((s) => !s.completed)
}

function circuitRest(sets: readonly PlannedSet[], set: PlannedSet, routine: RoutineRules): Rest | null {
  const rounds = groupByRound(sets)
  const lastRound = rounds[rounds.length - 1].sets
  const lastOrder = order(lastRound[lastRound.length - 1])
  if (lastRound.find((s) => order(s) === lastOrder)?.id === set.id) return null

  const round = rounds.find((r) => r.round === set.set_number)!.sets
  const isLastOfRound = order(set) === order(round[round.length - 1])
  const seconds = isLastOfRound ? routine.round_rest_seconds : routine.circuit_rest_seconds
  return seconds && seconds > 0 ? { kind: isLastOfRound ? 'round' : 'circuit', seconds } : null
}

function standardRest(sets: readonly PlannedSet[], set: PlannedSet, routine: RoutineRules | null | undefined): Rest | null {
  const block = sets.filter((s) => blockKey(s) === blockKey(set))

  // Bi-set: no rest until the last half of the pair is done.
  if (position(set) !== Math.max(...block.filter((s) => s.set_number === set.set_number).map(position))) return null

  // "Last" means last in play order, whatever has been completed so far.
  const lastOrder = Math.max(...sets.map(order))
  const lastBlock = sets.filter((s) => order(s) === lastOrder)
  const lastSetNumber = Math.max(...lastBlock.map((s) => s.set_number))
  const lastPair = lastBlock.filter((s) => s.set_number === lastSetNumber)
  const lastPosition = Math.max(...lastPair.map(position))
  if (lastPair.find((s) => position(s) === lastPosition)?.id === set.id) return null

  const isLastOfBlock = set.set_number === Math.max(...block.map((s) => s.set_number))
  const own = set.routine_exercises?.rest_seconds ?? null
  const seconds = isLastOfBlock ? (routine?.inter_exercise_rest_seconds ?? own) : own
  return seconds && seconds > 0 ? { kind: isLastOfBlock ? 'exercise' : 'set', seconds } : null
}

/** The rest that follows a set, or null when there is none. */
export function restAfterSet(
  sets: readonly PlannedSet[],
  setId: string,
  routine: RoutineRules | null | undefined,
): Rest | null {
  const set = sets.find((s) => s.id === setId)
  if (!set) return null
  return routine?.is_circuit ? circuitRest(sets, set, routine) : standardRest(sets, set, routine)
}
