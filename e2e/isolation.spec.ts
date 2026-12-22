import { OTHER } from '../scripts/lib/e2e-db.mjs'
import { calendarToday, expect, goTo, signIn, test } from './support'

test("another user's routines and history never show", async ({ page, db }) => {
  // The data that must stay hidden is there.
  const { rows } = await db.query(
    'select count(*)::int as n from workout_sessions where user_id = $1',
    [OTHER.id],
  )
  expect(rows).toEqual([{ n: 2 }])

  await signIn(page)
  await expect(page.getByText('Nenhuma rotina ainda.')).toBeVisible()
  await expect(page.getByText(OTHER.routineName)).toHaveCount(0)
  await expect(page.getByText('Em andamento')).toHaveCount(0)

  await goTo(page, 'Treinos')
  await expect(page).toHaveURL(/\/routines$/)
  await expect(page.getByRole('heading', { name: 'Treinos', level: 1 })).toBeVisible()
  await expect(page.getByText(OTHER.routineName)).toHaveCount(0)

  await goTo(page, 'Calendário')
  await expect(calendarToday(page)).toBeDisabled()

  await goTo(page, 'Dashboard')
  await expect(page.getByRole('heading', { name: 'Esta semana · 0 treinos' })).toBeVisible()
  await expect(page.getByText(OTHER.routineName)).toHaveCount(0)

  for (const sessionId of [OTHER.finishedSessionId, OTHER.openSessionId]) {
    await page.goto(`/workout/${sessionId}`)
    await expect(page.getByText('Sessão não encontrada.')).toBeVisible()
    await expect(page.getByText(OTHER.routineName)).toHaveCount(0)
  }
})
