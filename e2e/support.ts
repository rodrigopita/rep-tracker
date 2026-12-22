import { expect, test as base, type Page } from '@playwright/test'
import type { Client } from 'pg'
import { connect, resetDevUser } from '../scripts/lib/e2e-db.mjs'

export { expect }

/** `db` is the throwaway database, as its owner. The signed-in user starts each test empty. */
export const test = base.extend<{ db: Client }>({
  db: [
    async ({}, use) => {
      const client = await connect(process.env.E2E_DATABASE_URL!)
      await resetDevUser(client)
      await use(client)
      await client.end()
    },
    { auto: true },
  ],
})

export async function signIn(page: Page) {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Entrar como desenvolvedor' }).click()
  await expect(page.getByRole('heading', { name: 'Treinos' })).toBeVisible()
}

export async function goTo(page: Page, tab: 'Início' | 'Treinos' | 'Calendário' | 'Dashboard') {
  await page.getByRole('link', { name: tab, exact: true }).click()
}

/** Starts and completes the next set that can be done. */
export async function doNextSet(page: Page) {
  await page.getByRole('button', { name: 'Iniciar série', disabled: false }).first().click()
  await page.getByRole('button', { name: 'Completar série' }).click()
}

/** Today's cell of the calendar, in the app's time zone. */
export function calendarToday(page: Page) {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', day: 'numeric' })
    .format(new Date())
  return page.getByRole('button', { name: day, exact: true })
}
