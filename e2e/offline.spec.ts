import { DEV_USER, insertRoutine } from '../scripts/lib/e2e-db.mjs'
import { doNextSet, expect, signIn, test } from './support'

test('sets done without a connection are kept and save by themselves', async ({ page, context, db }) => {
  // The save queue gives up only after about 12 s of retries.
  test.setTimeout(60_000)
  await insertRoutine(db, {
    id: crypto.randomUUID(),
    userId: DEV_USER.id,
    name: 'Treino sem rede',
    variants: ['Tradicional'],
    sets: 3,
  })
  const stored = async () => {
    const { rows } = await db.query(
      `select w.set_number, w.completed from workout_sets w
       join workout_sessions s on s.id = w.session_id
       where s.user_id = $1 order by w.set_number`,
      [DEV_USER.id],
    )
    return rows
  }
  const sets = (...completed: boolean[]) => completed.map((done, i) => ({ set_number: i + 1, completed: done }))

  await signIn(page)
  await page.getByRole('button', { name: 'Iniciar', exact: true }).click()
  await expect(page.getByText('0 / 3 séries')).toBeVisible()

  await context.setOffline(true)
  await doNextSet(page)
  await doNextSet(page)
  await expect(page.getByText('2 / 3 séries')).toBeVisible()

  const alert = page.getByRole('alert').filter({ hasText: 'não foram salvas' })
  await expect(alert).toContainText('2 séries não foram salvas', { timeout: 30_000 })
  await expect(page.getByRole('img', { name: 'Série não salva' })).toHaveCount(2)
  await expect(page.getByText('2 / 3 séries')).toBeVisible()
  expect(await stored()).toEqual(sets(false, false, false))

  await context.setOffline(false)
  await expect(alert).toBeHidden()
  await expect(page.getByRole('img', { name: 'Série não salva' })).toHaveCount(0)
  await expect.poll(stored).toEqual(sets(true, true, false))
})
