import { expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Helpers compartidos por la suite E2E.
 *
 * Nota: `helpers.ts` no termina en `.spec.ts`, así que Playwright lo ignora como
 * test (y Vitest lo ignora porque su include solo cubre `tests/<...>.test.ts`).
 */

export const DEMO_DISPATCHER = { email: 'dispatcher@demo.cl', password: 'demo1234' }
export const DEMO_DRIVER = { email: 'driver@demo.cl', password: 'demo1234' }
export const DEMO_ADMIN = { email: 'admin@demo.cl', password: 'demo1234' }

// Misma fuente de verdad que playwright.config.ts (no se puede importar el
// config desde un hook sin que Playwright lo parsee dos veces).
export const E2E_BASE_URL = `http://localhost:${process.env.E2E_PORT || 3100}`

export const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

/**
 * Espera a que Vue termine de hidratar. Sin esto, `fill()` puede llegar antes
 * de que existan los listeners de v-model y el formulario se envíe vacío.
 */
export async function waitForHydration(page: Page) {
  await page.waitForFunction(
    () => !!document.querySelector('#__nuxt')?.__vue_app__,
    undefined,
    { timeout: 30_000 },
  )
}

export async function fillField(page: Page, placeholder: string, value: string) {
  const field = page.getByPlaceholder(placeholder)
  await field.fill(value)
  // Verifica que el valor no lo haya pisado el patch de Vue al hidratar
  await expect(field).toHaveValue(value)
}

export async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await waitForHydration(page)
  await fillField(page, 'tu@email.com', email)
  await fillField(page, '••••••••', password)
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click()
}

export async function signUpDriver(api: APIRequestContext, email: string, password: string) {
  const res = await api.post('/api/auth/sign-up/email', {
    data: { name: 'Conductor E2E', email, password },
  })
  expect(res.ok(), `sign-up devolvió ${res.status()}`).toBeTruthy()
  const body = (await res.json()) as { user?: { id?: string } }
  expect(body.user?.id, 'sign-up no devolvió user.id').toBeTruthy()

  const driverRes = await api.post('/api/drivers/register', {
    data: { userId: body.user!.id, vehiclePlate: `E2E-${uniq().slice(-8).toUpperCase()}` },
  })
  expect(driverRes.ok(), `register devolvió ${driverRes.status()}`).toBeTruthy()
  return body.user!.id!
}

/**
 * Crea (o recrea) los datos demo. `runSeed` limpia y reinserta, así que es
 * idempotente: cada spec que lo necesita lo llama en su `beforeAll`.
 */
export async function seedDemoData(): Promise<APIRequestContext> {
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL })
  const res = await api.post('/api/seed')
  expect(res.ok(), `seed devolvió ${res.status()}`).toBeTruthy()
  return api
}

/** Resuelve cuando el dashboard confirma que el SSE está conectado. */
export function waitForSseConnection(page: Page): Promise<void> {
  const promise = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('El SSE no se conectó en 30s')), 30_000)
    page.on('console', (msg) => {
      if (msg.text().includes('[SSE] Connected successfully')) {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  // Evita un `unhandledRejection` si se rechaza antes de que el test la espere
  promise.catch(() => {})
  return promise
}
