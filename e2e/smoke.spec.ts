import { DEV_USER } from '../scripts/lib/e2e-db.mjs'
import { calendarToday, doNextSet, expect, goTo, signIn, test } from './support'

const NAME = 'Treino E2E'

test('build a routine, do the workout and find it in the history', async ({ page, db }) => {
  await signIn(page)

  await page.getByRole('button', { name: 'Novo treino' }).click()
  await page.getByLabel('Nome do treino').fill(NAME)
  await page.getByLabel('Meta de treinos (opcional)').fill('3')

  // A block with two sets, of different variants.
  const addExercise = page.getByRole('button', { name: 'Adicionar exercício' })
  await addExercise.click()
  await page.getByRole('button', { name: 'Flexão', exact: true }).click()
  await page.getByLabel('Variante da série 1').selectOption({ label: 'Tradicional' })
  await page.getByRole('button', { name: 'Série', exact: true }).click()
  await page.getByLabel('Variante da série 2').selectOption({ label: 'Diamante' })

  // A bi-set of one set.
  await addExercise.click()
  await page.getByRole('button', { name: 'Agachamento', exact: true }).click()
  await page.getByLabel('Variante da série 1').last().selectOption({ label: 'Livre' })
  await page.getByRole('button', { name: 'Bi-set', exact: true }).last().click()
  await page.getByRole('button', { name: 'Remada', exact: true }).click()
  await page.getByLabel('Variante secundária da série 1').selectOption({ label: 'Australiana' })

  await page.getByRole('button', { name: 'Salvar treino' }).click()
  await expect(page).toHaveURL(/\/routines$/)

  await goTo(page, 'Início')
  await page.getByRole('button', { name: 'Iniciar', exact: true }).click()
  await expect(page).toHaveURL(/\/workout\//)
  const sessionId = page.url().split('/').pop()

  await page.getByRole('button', { name: '＋ carga' }).first().click()
  await page.getByPlaceholder('kg').first().fill('12.5')
  // The second set is done with fewer reps than planned.
  await page.getByPlaceholder('10').nth(1).fill('8')
  for (let done = 1; done <= 4; done++) {
    await doNextSet(page)
    await expect(page.getByText(`${done} / 4 séries`)).toBeVisible()
  }
  await page.getByRole('button', { name: 'Finalizar treino' }).click()

  const summary = page.getByRole('dialog')
  await expect(summary.getByRole('heading', { name: 'Treino concluído!' })).toBeVisible()
  await expect(summary).toContainText(/4séries/)
  await expect(summary).toContainText(/38reps/)
  await summary.getByRole('button', { name: 'Voltar ao início' }).click()

  await goTo(page, 'Calendário')
  await calendarToday(page).click()
  await expect(page.getByText(NAME)).toBeVisible()
  await expect(page.getByText('4/4 séries')).toBeVisible()

  await goTo(page, 'Dashboard')
  await expect(page.getByRole('heading', { name: 'Esta semana · 1 treino' })).toBeVisible()
  await expect(page.getByText('1 de 3 sessões')).toBeVisible()

  const mine = [DEV_USER.id]
  const routines = await db.query('select name, archived_at from routines where user_id = $1', mine)
  expect(routines.rows).toEqual([{ name: NAME, archived_at: null }])

  const sessions = await db.query(
    'select id, completed_at from workout_sessions where user_id = $1',
    mine,
  )
  expect(sessions.rows).toEqual([{ id: sessionId, completed_at: expect.any(Date) }])

  const planned = await db.query(
    `select re.deleted_at from routine_exercises re
     join routines r on r.id = re.routine_id where r.user_id = $1`,
    mine,
  )
  expect(planned.rows).toEqual(Array(4).fill({ deleted_at: null }))

  const sets = await db.query(
    `select e.variant, re.display_order, re.superset_position, re.block_id, w.set_number,
            w.target_reps, w.actual_reps, w.weight_kg, w.completed, w.started_at, w.completed_at
     from workout_sets w
     join routine_exercises re on re.id = w.routine_exercise_id
     join exercises e on e.id = re.exercise_id
     where w.session_id = $1
     order by re.display_order, w.set_number, re.superset_position`,
    [sessionId],
  )
  const row = (
    variant: string,
    display_order: number,
    superset_position: number,
    set_number: number,
    actual_reps = 10,
    weight_kg: string | null = null,
  ) => ({
    variant, display_order, superset_position, set_number, actual_reps, weight_kg,
    target_reps: 10,
    completed: true,
    block_id: expect.any(String),
    started_at: expect.any(Date),
    completed_at: expect.any(Date),
  })
  expect(sets.rows).toEqual([
    row('Tradicional', 0, 0, 1, 10, '12.5'),
    row('Diamante', 0, 0, 2, 8),
    row('Livre', 1, 0, 1),
    row('Australiana', 1, 1, 1),
  ])
  const [first, second, main, pair] = sets.rows
  expect(first.block_id).toBe(second.block_id)
  expect(main.block_id).toBe(pair.block_id)
  expect(first.block_id).not.toBe(main.block_id)
  for (const set of sets.rows) {
    expect(set.completed_at.getTime()).toBeGreaterThanOrEqual(set.started_at.getTime())
    expect(sessions.rows[0].completed_at.getTime()).toBeGreaterThanOrEqual(set.completed_at.getTime())
  }
})
