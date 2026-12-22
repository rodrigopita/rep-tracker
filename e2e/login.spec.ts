import { expect, test } from '@playwright/test'

// The server without the development sign-in.
test.use({ baseURL: `http://localhost:${process.env.E2E_GOOGLE_PORT}` })

test('an unauthenticated visit lands on the login page', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Rep Tracker' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continuar com Google' })).toBeVisible()
})
