import { defineConfig, devices } from '@playwright/test'

const { E2E_PORT, E2E_GOOGLE_PORT, CI } = process.env

// scripts/e2e.mjs builds the app and sets the environment. Run alone, `next start` would
// load .env.local and could reach a real database.
if (!E2E_PORT || !E2E_GOOGLE_PORT) throw new Error('Run the E2E tests with `npm run test:e2e`')

const server = (port: string, env?: Record<string, string>) => ({
  command: `npx next start -H localhost -p ${port}`,
  url: `http://localhost:${port}/login`,
  reuseExistingServer: false,
  env,
})

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!CI,
  // One database and one development user, emptied before each test.
  workers: 1,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
  },
  // Mobile only: the app is built for phone use.
  projects: [
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 14'] } },
  ],
  // The same build twice: with the development sign-in, and with Google as in production.
  webServer: [server(E2E_PORT), server(E2E_GOOGLE_PORT, { DEV_AUTH: '' })],
})
