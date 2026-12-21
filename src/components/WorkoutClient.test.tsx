// Characterization of the sequencing the athlete sees on the workout screen:
// row order, which rows are locked, the rest after each set and what starts next.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkoutClient from '@/components/WorkoutClient'
import type { WorkoutSessionWithRoutine, WorkoutSetWithExercise } from '@/lib/types'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/app/actions/achievements', () => ({ checkAndUnlockAchievements: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) },
}))

type Row = {
  name: string
  set: number
  order: number
  pos?: number
  block?: string | null
  link?: string
  rest?: number
}

function makeSet(r: Row): WorkoutSetWithExercise {
  const link = r.link ?? `re-${r.name}`
  return {
    id: r.name,
    set_number: r.set,
    target_reps: 10,
    actual_reps: null,
    weight_kg: null,
    completed: false,
    completed_at: null,
    started_at: null,
    routine_exercise_id: link,
    routine_exercises: {
      id: link,
      block_id: r.block === undefined ? `b${r.order}` : r.block,
      display_order: r.order,
      superset_position: r.pos ?? 0,
      rest_seconds: r.rest ?? null,
      exercises: { variant: `v-${r.name};`, exercise_classes: { name: `C${r.order}-${r.pos ?? 0}`, is_timed: false } },
    },
  } as unknown as WorkoutSetWithExercise
}

function show(rows: Row[], routine: Partial<WorkoutSessionWithRoutine['routines']>) {
  const session = {
    id: 's',
    date: '2026-03-10',
    routines: { name: 'R', is_circuit: false, ...routine },
  } as WorkoutSessionWithRoutine
  render(<WorkoutClient session={session} initialSets={rows.map(makeSet)} />)
}

const nameOf = (button: HTMLElement) => button.parentElement!.textContent!.match(/v-(\w+?);/)![1]
const rowButtons = () => screen.getAllByRole('button', { name: /(Iniciar|Completar) série/ })
const unlocked = () => screen.queryAllByRole('button', { name: 'Iniciar série' }).filter((b) => !(b as HTMLButtonElement).disabled && !b.querySelector('.text-green-500'))
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }
const restShown = () => screen.queryByText(/Descanso:/)?.querySelector('span')?.textContent

/** Starts the first row and follows the screen: "name rest" per completed set. */
async function playThrough() {
  const trace: string[] = []
  await click(unlocked()[0])
  for (;;) {
    let active = screen.queryByRole('button', { name: 'Completar série' })
    if (!active) {
      const next = unlocked()[0]
      if (!next) return trace
      await click(next)
      active = screen.getByRole('button', { name: 'Completar série' })
    }
    const name = nameOf(active)
    await click(active)
    const rest = restShown()
    trace.push(rest ? `${name} ${rest}` : name)
    if (rest) await click(screen.getByRole('button', { name: 'Pronto' }))
  }
}

const padrao: Row[] = [
  { name: 'b1', set: 1, order: 2, rest: 20 },
  { name: 'a1', set: 1, order: 1, rest: 45 },
  { name: 'a2', set: 2, order: 1, rest: 45 },
  { name: 'b2', set: 2, order: 2, rest: 20 },
]

describe('workout screen sequencing', () => {
  it('Padrão: blocks by display order, per-set rest, then between-exercise rest', async () => {
    show(padrao, { inter_exercise_rest_seconds: 90 })
    expect(rowButtons().map(nameOf)).toEqual(['a1', 'a2', 'b1', 'b2'])
    expect(await playThrough()).toEqual(['a1 45s', 'a2 1:30', 'b1 20s', 'b2'])
  })

  it('Padrão: without a between-exercise rest the block rest applies', async () => {
    show(padrao, { inter_exercise_rest_seconds: null })
    expect(await playThrough()).toEqual(['a1 45s', 'a2 45s', 'b1 20s', 'b2'])
  })

  it('Padrão: a between-exercise rest of zero means no rest', async () => {
    show(padrao, { inter_exercise_rest_seconds: 0 })
    expect(await playThrough()).toEqual(['a1 45s', 'a2', 'b1 20s', 'b2'])
  })

  it('bi-set: main then secondary, rest only after the pair', async () => {
    show(
      [
        { name: 'a1', set: 1, order: 1, rest: 45 },
        { name: 'a2', set: 2, order: 1, rest: 45 },
        { name: 'x1', set: 1, order: 1, pos: 1, rest: 45 },
        { name: 'x2', set: 2, order: 1, pos: 1, rest: 45 },
        { name: 'b1', set: 1, order: 2, rest: 20 },
      ],
      { inter_exercise_rest_seconds: 90 },
    )
    expect(rowButtons().map(nameOf)).toEqual(['a1', 'x1', 'a2', 'x2', 'b1'])
    expect(await playThrough()).toEqual(['a1', 'x1 45s', 'a2', 'x2 1:30', 'b1'])
  })

  it('Circuito: rounds, shared rest inside a round and round rest between', async () => {
    show(
      [
        { name: 'b1', set: 1, order: 2, rest: 99, block: 'B' },
        { name: 'a1', set: 1, order: 1, rest: 99, block: 'A' },
        { name: 'a2', set: 2, order: 1, rest: 99, block: 'A' },
        { name: 'b2', set: 2, order: 2, rest: 99, block: 'B' },
      ],
      { is_circuit: true, circuit_rest_seconds: 15, round_rest_seconds: 120 },
    )
    expect(rowButtons().map(nameOf)).toEqual(['a1', 'b1', 'a2', 'b2'])
    expect(await playThrough()).toEqual(['a1 15s', 'b1 2:00', 'a2 15s', 'b2'])
  })

  it('legacy rows without block_id group by routine exercise', async () => {
    show(
      [
        { name: 'b1', set: 1, order: 2, block: null, link: 'B', rest: 30 },
        { name: 'a1', set: 1, order: 1, block: null, link: 'A', rest: 40 },
        { name: 'a2', set: 2, order: 1, block: null, link: 'A', rest: 40 },
      ],
      {},
    )
    expect(rowButtons().map(nameOf)).toEqual(['a1', 'a2', 'b1'])
    expect(await playThrough()).toEqual(['a1 40s', 'a2 40s', 'b1'])
  })

  it('locks later rows of a card, and every other row while a set is active', async () => {
    show(padrao, {})
    expect(unlocked().map(nameOf)).toEqual(['a1', 'b1'])
    await click(unlocked()[0])
    expect(unlocked()).toEqual([])
  })

  it('out of order: the last block gives no final rest and nothing auto-starts backwards', async () => {
    show(padrao, { inter_exercise_rest_seconds: 90 })
    await click(unlocked()[1])
    await click(screen.getByRole('button', { name: 'Completar série' }))
    expect(restShown()).toBe('20s')
    await click(screen.getByRole('button', { name: 'Pronto' }))
    await click(screen.getByRole('button', { name: 'Completar série' }))
    expect(restShown()).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Completar série' })).toBeNull()
    expect(unlocked().map(nameOf)).toEqual(['a1'])
  })
})
