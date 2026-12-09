import { defineConfig, devices } from '@playwright/test'

// Puerto propio: así un `npm run dev` local en :3000 no choca con la suite E2E.
const PORT = Number(process.env.E2E_PORT || 3100)
const baseURL = `http://localhost:${PORT}`

/**
 * E2E smoke (F7).
 *
 * - La DB es un SQLite local (`file:./e2e.db`): cero dependencias externas en CI.
 * - El webServer aplica las migraciones antes de levantar `nuxt dev`, así que
 *   cada corrida empieza con un esquema recién creado.
 * - `reuseExistingServer` deja usar un dev server ya levantado en local.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: `npx tsx scripts/apply-migrations.ts && npm run dev -- --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      NODE_ENV: 'development',
      DATABASE_URL: process.env.E2E_DATABASE_URL || 'file:./e2e.db',
      DATABASE_AUTH_TOKEN: '',
      BETTER_AUTH_URL: baseURL,
      BETTER_AUTH_SECRET: 'e2e-only-secret-key-with-at-least-32-characters',
      // La suite hace ~8 sign-in/sign-up por corrida; con Redis configurado el
      // contador de `auth` es compartido (mismo IP), así que se sube el límite
      // para que correr la suite varias veces seguidas no dispare 429.
      AUTH_RATE_LIMIT_MAX: '500',
    },
  },
})
