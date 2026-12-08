import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'

/**
 * Smoke E2E (F7): autenticación + acceso por rol.
 *
 * La suite corre contra un servidor propio (puerto 3100) con una DB SQLite
 * dedicada (`e2e.db`), así que el seed no toca la base de desarrollo local.
 */

const DEMO_DISPATCHER = { email: 'dispatcher@demo.cl', password: 'demo1234' }

// Misma fuente de verdad que playwright.config.ts (no se puede importar el
// config desde un hook sin que Playwright lo parsee dos veces).
const E2E_BASE_URL = `http://localhost:${process.env.E2E_PORT || 3100}`

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

/**
 * Espera a que Vue termine de hidratar. Sin esto, `fill()` puede llegar antes
 * de que existan los listeners de v-model y el formulario se envíe vacío.
 */
async function waitForHydration(page: import('@playwright/test').Page) {
  await page.waitForFunction(
    () => !!document.querySelector('#__nuxt')?.__vue_app__,
    undefined,
    { timeout: 30_000 },
  )
}

async function fillField(page: import('@playwright/test').Page, placeholder: string, value: string) {
  const field = page.getByPlaceholder(placeholder)
  await field.fill(value)
  // Verifica que el valor no lo haya pisado el patch de Vue al hidratar
  await expect(field).toHaveValue(value)
}

async function login(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login')
  await waitForHydration(page)
  await fillField(page, 'tu@email.com', email)
  await fillField(page, '••••••••', password)
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click()
}

async function signUpDriver(api: APIRequestContext, email: string, password: string) {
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

test.describe('Visitante sin sesión', () => {
  test('la raiz redirige a /login', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: 'Iniciar Sesión' })).toBeVisible()
  })

  test('/dashboard redirige a /login', async ({ page }) => {
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('/chofer redirige a /login', async ({ page }) => {
    await page.goto('/chofer')
    await expect(page).toHaveURL(/\/login$/)
  })
})

test.describe('Conductor', () => {
  test('el registro crea la cuenta y entra a /chofer', async ({ page }) => {
    const email = `driver+${uniq()}@e2e.test`

    await page.goto('/register')
    await waitForHydration(page)
    await fillField(page, 'Tu nombre', 'Conductor E2E')
    await fillField(page, 'tu@email.com', email)
    await fillField(page, '••••••••', 'Password123!')
    await fillField(page, 'Ej: FL-99-PT', `E2E-${uniq().slice(-8).toUpperCase()}`)
    await page.getByRole('button', { name: 'Crear Cuenta' }).click()

    await expect(page).toHaveURL(/\/chofer/)
    await expect(page.getByRole('heading', { name: 'Mi Ruta Hoy' })).toBeVisible()
  })

  test('login de conductor recién registrado entra a /chofer', async ({ page, request }) => {
    const email = `driver+${uniq()}@e2e.test`
    const password = 'Password123!'
    await signUpDriver(request, email, password)

    await login(page, email, password)
    await expect(page).toHaveURL(/\/chofer/)
    await expect(page.getByRole('heading', { name: 'Mi Ruta Hoy' })).toBeVisible()
  })

  test('un conductor no puede entrar a /dashboard', async ({ page, request }) => {
    const email = `driver+${uniq()}@e2e.test`
    const password = 'Password123!'
    await signUpDriver(request, email, password)

    await login(page, email, password)
    await expect(page).toHaveURL(/\/chofer/)

    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/chofer/)
  })

  test('credenciales inválidas muestran error y no navegan', async ({ page }) => {
    await login(page, `nobody+${uniq()}@e2e.test`, 'wrong-password')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByText(/Invalid email or password|Credenciales inválidas/i)).toBeVisible()
  })
})

test.describe('Despachador', () => {
  let api: APIRequestContext

  test.beforeAll(async () => {
    // El seed limpia y recrea datos: por eso la suite tiene servidor y DB propios.
    api = await pwRequest.newContext({ baseURL: E2E_BASE_URL })
    const res = await api.post('/api/seed')
    expect(res.ok(), `seed devolvió ${res.status()}`).toBeTruthy()
  })

  test.afterAll(async () => {
    await api?.dispose()
  })

  test('login de dispatcher entra a /dashboard con datos', async ({ page }) => {
    await login(page, DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)

    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.getByRole('link', { name: 'Rutas' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Analytics' })).toBeVisible()
    await expect(page.getByText('Flota', { exact: true })).toBeVisible()
    // Los datos del seed aparecen (5 conductores) y no queda el spinner de carga
    await expect(page.getByText(/Todos \(\d+\)/)).toBeVisible()
  })

  test('logout vuelve a /login', async ({ page }) => {
    await login(page, DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)
    await expect(page).toHaveURL(/\/dashboard/)

    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
})
