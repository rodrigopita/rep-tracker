// Characterization of the sequencing the athlete sees on the workout screen:
// row order, which rows are locked, the rest after each set and what starts next.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkAndUnlockAchievements } from '@/app/actions/achievements'
import { finishSession, saveSet } from '@/app/actions/sessions'
import { setSaves } from '@/components/workout/save-queue'
import WorkoutClient from '@/components/WorkoutClient'
import type { WorkoutSessionWithRoutine, WorkoutSetWithExercise } from '@/lib/types'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/app/actions/achievements', () => ({ checkAndUnlockAchievements: vi.fn() }))
vi.mock('@/app/actions/sessions', () => ({
  saveSet: vi.fn(async () => ({ ok: true, data: null })),
  finishSession: vi.fn(),
}))

const saved = { ok: true, data: null } as never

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

afterEach(() => setSaves.clear())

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

describe('workout screen saving', () => {
  afterEach(() => {
    setSaves.clear()
    vi.useRealTimers()
    vi.mocked(saveSet).mockReset().mockResolvedValue(saved)
  })

  const wait = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }

  it('keeps a set completed when its save fails, marks it and saves it on retry', async () => {
    vi.useFakeTimers()
    vi.mocked(saveSet).mockRejectedValue(new Error('offline'))
    show(padrao, {})

    await click(unlocked()[0])
    await click(screen.getByRole('button', { name: 'Completar série' }))
    expect(screen.getByText('1 / 4 séries')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()

    await wait(60_000)
    expect(screen.getByRole('alert')).toHaveTextContent('1 série não foi salva.')
    expect(screen.getByRole('img', { name: 'Série não salva' })).toBeInTheDocument()
    expect(screen.getByText('1 / 4 séries')).toBeInTheDocument()

    // Finishing says so and does not finish.
    await click(screen.getByRole('button', { name: 'Finalizar treino' }))
    expect(finishSession).not.toHaveBeenCalled()
    expect(screen.getByText('1 / 4 séries')).toBeInTheDocument()

    vi.mocked(saveSet).mockResolvedValue(saved)
    await click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await wait(0)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('img', { name: 'Série não salva' })).toBeNull()
    expect(vi.mocked(saveSet).mock.lastCall![0]).toMatchObject({ setId: 'a1', completion: { actualReps: 10 } })
  })

  it('shows and plays a set that lost its routine exercise', async () => {
    const orphan = { ...makeSet({ name: 'z', set: 2, order: 3 }), routine_exercise_id: null, routine_exercises: null }
    const session = { id: 's', date: '2026-03-10', routines: { name: 'R', is_circuit: false } }
    for (const is_circuit of [false, true]) {
      const { unmount } = render(
        <WorkoutClient
          session={{ ...session, routines: { ...session.routines, is_circuit } } as WorkoutSessionWithRoutine}
          initialSets={[makeSet(padrao[1]), orphan]}
        />,
      )
      expect(screen.getAllByText('Exercício removido').length).toBeGreaterThan(0)
      const buttons = screen.getAllByRole('button', { name: 'Iniciar série' })
      await click(buttons[buttons.length - 1])
      await click(screen.getByRole('button', { name: 'Completar série' }))
      expect(screen.getByText('1 / 2 séries')).toBeInTheDocument()
      unmount()
      setSaves.clear()
    }
  })

  it('shows saved weights again in a circuit', () => {
    const set = { ...makeSet({ name: 'a1', set: 1, order: 1, block: 'A' }), completed: true, weight_kg: 12 }
    const session = { id: 's', date: '2026-03-10', routines: { name: 'R', is_circuit: true } }
    render(<WorkoutClient session={session as WorkoutSessionWithRoutine} initialSets={[set]} />)
    expect(screen.getByDisplayValue('12')).toBeInTheDocument()
  })

  it('finishes after the saves and sums up with the shared duration, without seconds as reps', async () => {
    vi.mocked(finishSession).mockResolvedValue({
      ok: true,
      data: { finishedNow: true, periodCompleted: null } as never,
    })
    vi.mocked(checkAndUnlockAchievements).mockResolvedValue({ ok: true, data: [] })
    const at = (minute: number) => `2026-03-10T10:${String(minute).padStart(2, '0')}:00.000Z`
    const done = (name: string, order: number, timed: boolean, from: number, to: number) => {
      const set = makeSet({ name, set: 1, order })
      set.routine_exercises!.exercises.exercise_classes.is_timed = timed
      return { ...set, completed: true, actual_reps: timed ? 60 : 8, started_at: at(from), completed_at: at(to) }
    }
    const session = { id: 's', date: '2026-03-10', routines: { name: 'R', is_circuit: false } }
    render(
      <WorkoutClient
        session={session as WorkoutSessionWithRoutine}
        initialSets={[done('a', 1, false, 0, 1), done('b', 2, true, 29, 30)]}
      />,
    )
    await click(screen.getByRole('button', { name: 'Finalizar treino' }))

    const card = (label: string) => within(screen.getByRole('dialog')).getByText(label).previousSibling
    expect(card('reps')).toHaveTextContent('8')
    expect(card('duração')).toHaveTextContent('30 min')
    expect(card('tempo ativo')).toHaveTextContent('2 min')
  })
})
