import { fireEvent, render, screen } from '@testing-library/react'
import { Toaster } from 'sonner'
import { beforeAll, expect, it, vi } from 'vitest'
import { saveRoutine, setRoutineArchived } from '@/app/actions/routines'
import RoutineForm from './RoutineForm'
import RoutinesClient from './RoutinesClient'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/app/actions/routines', () => ({ saveRoutine: vi.fn(), setRoutineArchived: vi.fn() }))

beforeAll(() => {
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
})

it('puts the routine back when archiving fails, and retries it', async () => {
  vi.mocked(setRoutineArchived)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, data: null })
  const routine = {
    id: 'r1',
    name: 'Treino A',
    is_circuit: false,
    archived_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    inter_exercise_rest_seconds: null,
    round_rest_seconds: null,
    circuit_rest_seconds: null,
  }
  render(
    <>
      <Toaster />
      <RoutinesClient routines={[routine]} archivedRoutines={[]} />
    </>,
  )

  fireEvent.click(screen.getByTitle('Arquivar treino'))

  const retry = await screen.findByText('Tentar de novo')
  expect(screen.getByText('Treino A')).toBeInTheDocument()
  expect(screen.queryByText(/Arquivados/)).not.toBeInTheDocument()

  fireEvent.click(retry)
  expect(await screen.findByText('Arquivados (1)')).toBeInTheDocument()
  expect(screen.queryByTitle('Arquivar treino')).not.toBeInTheDocument()
})

it('keeps the draft when a save fails, and retries what is on screen with the same ids', async () => {
  vi.mocked(saveRoutine)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, data: null })
  render(
    <>
      <Toaster />
      <RoutineForm allExercises={[]} isAdmin />
    </>,
  )
  const name = screen.getByLabelText('Nome do treino')
  fireEvent.change(name, { target: { value: 'Push' } })
  fireEvent.click(screen.getByText('Adicionar exercício'))
  fireEvent.change(screen.getByPlaceholderText('Filtrar… ex: "flexao"'), { target: { value: 'Ponte' } })
  fireEvent.click(screen.getByText('Criar "Ponte"'))
  fireEvent.click(screen.getByText('Salvar treino'))

  const retry = await screen.findByText('Tentar de novo')
  expect(name).toHaveValue('Push')
  expect(screen.getByLabelText('Variante da série 1')).toHaveDisplayValue('Padrão')

  fireEvent.change(name, { target: { value: 'Push 2' } })
  fireEvent.click(retry)

  await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/routines'))
  const [[first], [second]] = vi.mocked(saveRoutine).mock.calls
  expect(second).toEqual({ ...first, name: 'Push 2' })
})
