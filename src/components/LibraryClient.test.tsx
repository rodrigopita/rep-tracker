import { fireEvent, render, screen } from '@testing-library/react'
import { Toaster } from 'sonner'
import { expect, it, vi } from 'vitest'
import { createVariant } from '@/app/actions/exercises'
import LibraryClient from './LibraryClient'

vi.mock('@/app/actions/exercises', () => ({
  createClass: vi.fn(),
  createVariant: vi.fn(),
  deleteClass: vi.fn(),
  deleteVariant: vi.fn(),
}))

it('keeps the typed text when a save fails, and retries it', async () => {
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  vi.mocked(createVariant)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, data: { id: 'e1', variant: 'Diamante' } })
  render(
    <>
      <Toaster />
      <LibraryClient classes={[{ id: 'c1', name: 'Flexão', is_timed: false, exercises: [] }]} isAdmin />
    </>,
  )

  fireEvent.click(screen.getByLabelText('Adicionar variante a Flexão'))
  fireEvent.change(screen.getByPlaceholderText('Nome da variante'), { target: { value: 'Diamante' } })
  fireEvent.click(screen.getByLabelText('Salvar variante'))

  const retry = await screen.findByText('Tentar de novo')
  expect(screen.getByText('Erro ao adicionar variante.')).toBeInTheDocument()
  expect(screen.getByPlaceholderText('Nome da variante')).toHaveValue('Diamante')

  fireEvent.click(retry)
  expect(await screen.findByText('Variante adicionada!')).toBeInTheDocument()
  expect(screen.queryByPlaceholderText('Nome da variante')).not.toBeInTheDocument()
  expect(screen.getByText('Diamante')).toBeInTheDocument()
  expect(createVariant).toHaveBeenLastCalledWith({ classId: 'c1', variant: 'Diamante' })
})
