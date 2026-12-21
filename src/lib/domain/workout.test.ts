import { describe, expect, it } from 'vitest'
import {
  blockKey,
  groupByBlock,
  isBlocked,
  nextSet,
  playOrder,
  restAfterSet,
  type PlannedSet,
  type RoutineRules,
} from '@/lib/domain/workout'

const routine = (rules: Partial<RoutineRules> = {}): RoutineRules => ({
  is_circuit: false,
  inter_exercise_rest_seconds: null,
  round_rest_seconds: null,
  circuit_rest_seconds: null,
  ...rules,
})

/** One block of `count` sets; a bi-set gets a secondary row per set. */
function block(order: number, count: number, { rest = 60 as number | null, biset = false, legacy = false } = {}) {
  return Array.from({ length: count }, (_, i) => i + 1).flatMap((n) =>
    (biset ? [0, 1] : [0]).map((pos): PlannedSet => ({
      id: `${order}.${n}.${pos}`,
      set_number: n,
      completed: false,
      routine_exercise_id: legacy ? `re-${order}` : `re-${order}.${n}.${pos}`,
      routine_exercises: {
        block_id: legacy ? null : `block-${order}`,
        display_order: order,
        superset_position: pos,
        rest_seconds: rest,
      },
    })),
  )
}

const ids = (sets: PlannedSet[]) => sets.map((s) => s.id)

describe('rest rules', () => {
  const sets = [...block(1, 2, { rest: 45 }), ...block(2, 2, { rest: 20 })]
  const circuit = routine({ is_circuit: true, circuit_rest_seconds: 15, round_rest_seconds: 120 })

  it('per-set rest: a set inside a block rests for the block value', () => {
    expect(restAfterSet(sets, '1.1.0', routine({ inter_exercise_rest_seconds: 90 }))).toEqual({ kind: 'set', seconds: 45 })
  })

  it('between-exercise rest: the last set of a block uses the routine value, else its own', () => {
    expect(restAfterSet(sets, '1.2.0', routine({ inter_exercise_rest_seconds: 90 }))).toEqual({ kind: 'exercise', seconds: 90 })
    expect(restAfterSet(sets, '1.2.0', routine())).toEqual({ kind: 'exercise', seconds: 45 })
    expect(restAfterSet(sets, '1.2.0', routine({ inter_exercise_rest_seconds: 0 }))).toBeNull()
  })

  it('circuit shared rest: inside a round, per-exercise values are ignored', () => {
    expect(restAfterSet(sets, '1.1.0', circuit)).toEqual({ kind: 'circuit', seconds: 15 })
    expect(restAfterSet(sets, '1.1.0', routine({ is_circuit: true }))).toBeNull()
  })

  it('round rest: the last set of a round, with no fallback', () => {
    expect(restAfterSet(sets, '2.1.0', circuit)).toEqual({ kind: 'round', seconds: 120 })
    expect(restAfterSet(sets, '2.1.0', routine({ is_circuit: true, circuit_rest_seconds: 15 }))).toBeNull()
  })

  it('bi-set rest: none after the main half', () => {
    const pair = block(1, 2, { biset: true })
    expect(restAfterSet(pair, '1.1.0', routine())).toBeNull()
    expect(restAfterSet(pair, '1.1.1', routine())).toEqual({ kind: 'set', seconds: 60 })
  })
})

describe('next set', () => {
  it('does not go back to a skipped block', () => {
    const sets = [...block(1, 1), ...block(2, 1)]
    sets[1].completed = true
    expect(nextSet(sets, '2.1.0', false)).toBeNull()
  })

  it('returns null for an unknown set', () => {
    expect(nextSet(block(1, 1), 'nope', false)).toBeNull()
  })
})

describe('blocking', () => {
  const sets = block(1, 3)

  it('locks sets behind an incomplete one', () => {
    expect(sets.map((s) => isBlocked(s, sets, []))).toEqual([false, true, true])
  })

  it('locks every other set while one is active', () => {
    expect(sets.map((s) => isBlocked(s, sets, ['1.1.0']))).toEqual([false, true, true])
    expect(isBlocked(sets[0], sets, ['elsewhere'])).toBe(true)
  })
})

describe('sets that lost their routine exercise', () => {
  it('group together, last, with no rest of their own', () => {
    const lost: PlannedSet = { id: 'lost', set_number: 1, completed: false, routine_exercise_id: null, routine_exercises: null }
    const sets = [lost, ...block(1, 1)]
    expect(blockKey(lost)).toBe('unknown')
    expect(ids(playOrder(sets, false))).toEqual(['1.1.0', 'lost'])
    expect(restAfterSet(sets, 'lost', routine())).toBeNull()
  })
})

// Small seeded generator (mulberry32), so a failing case can be replayed.
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A shuffled workout mixing bi-sets and legacy blocks. Circuits have no secondaries. */
function workout(seed: number) {
  const next = random(seed)
  const int = (max: number) => 1 + Math.floor(next() * max)
  const isCircuit = next() < 0.5
  const sets = Array.from({ length: int(5) }, (_, i) =>
    block(i + 1, int(4), {
      rest: int(90),
      biset: !isCircuit && next() < 0.4,
      legacy: next() < 0.3,
    }),
  ).flat()
  for (let i = sets.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[sets[i], sets[j]] = [sets[j], sets[i]]
  }
  const rules = routine({
    is_circuit: isCircuit,
    inter_exercise_rest_seconds: next() < 0.5 ? int(120) : null,
    round_rest_seconds: int(120),
    circuit_rest_seconds: int(30),
  })
  return { sets, rules, isCircuit }
}

describe('properties over generated workouts', () => {
  const workouts = Array.from({ length: 300 }, (_, seed) => ({ seed, ...workout(seed) }))

  it('each set appears exactly once', () => {
    for (const { seed, sets, isCircuit } of workouts) {
      expect(ids(playOrder(sets, isCircuit)).sort(), `seed ${seed}`).toEqual(ids(sets).sort())
    }
  })

  it('a secondary comes right after its main', () => {
    for (const { seed, sets } of workouts) {
      for (const group of groupByBlock(sets)) {
        group.forEach((set, i) => {
          if (set.routine_exercises!.superset_position !== 1) return
          expect(group[i - 1]?.id, `seed ${seed}`).toBe(set.id.replace(/1$/, '0'))
        })
      }
    }
  })

  it('following next set walks the play order', () => {
    for (const { seed, sets, isCircuit } of workouts) {
      const planned = playOrder(sets, isCircuit)
      planned.forEach((set, i) => {
        const pending = sets.map((s) => ({ ...s, completed: ids(planned.slice(0, i + 1)).includes(s.id) }))
        expect(nextSet(pending, set.id, isCircuit)?.id, `seed ${seed}`).toBe(planned[i + 1]?.id)
      })
    }
  })

  it('there is no rest between bi-set halves', () => {
    for (const { seed, sets, rules } of workouts) {
      for (const set of sets) {
        const hasSecondary = sets.some((s) => s.id === set.id.replace(/0$/, '1') && s.id !== set.id)
        if (hasSecondary) expect(restAfterSet(sets, set.id, rules), `seed ${seed}`).toBeNull()
      }
    }
  })

  it('there is no rest after the last set, and a rest after every other pair or set', () => {
    for (const { seed, sets, rules, isCircuit } of workouts) {
      const planned = playOrder(sets, isCircuit)
      planned.forEach((set, i) => {
        const following = planned[i + 1]
        const midPair = following?.routine_exercises!.superset_position === 1
        const rest = restAfterSet(sets, set.id, rules)
        if (!following || midPair) expect(rest, `seed ${seed} ${set.id}`).toBeNull()
        else expect(rest, `seed ${seed} ${set.id}`).not.toBeNull()
      })
    }
  })
})
