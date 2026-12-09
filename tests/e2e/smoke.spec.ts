import { test, expect } from '@playwright/test'
import {
  DEMO_DISPATCHER,
  login,
  seedDemoData,
  signUpDriver,
  uniq,
} from './helpers'

/**
 * Smoke E2E (F7): autenticación + acceso por rol.
 *
 * La suite corre contra un servidor propio (puerto 3100) con una DB SQLite
 * dedicada (`e2e.db`), así que el seed no toca la base de desarrollo local.
 */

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
    await page.waitForFunction(() => !!document.querySelector('#__nuxt')?.__vue_app__)
    await page.getByPlaceholder('Tu nombre').fill('Conductor E2E')
    await page.getByPlaceholder('tu@email.com').fill(email)
    await page.getByPlaceholder('••••••••').fill('Password123!')
    await page.getByPlaceholder('Ej: FL-99-PT').fill(`E2E-${uniq().slice(-8).toUpperCase()}`)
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
  test.beforeAll(async () => {
    await (await seedDemoData()).dispose()
  })

  test('login de dispatcher entra a /dashboard con datos', async ({ page }) => {
    await login(page, DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)

    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.getByRole('link', { name: 'Rutas' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Analytics' })).toBeVisible()
    await expect(page.getByText('Flota', { exact: true })).toBeVisible()
    // Los datos del seed aparecen (5 conductores) y no queda el spinner de carga
    await expect(page.getByText(/Todos \(\d+\)/)).toBeVisible()

    // Regresión: CARTO exige API key desde sep-2026 y devolvía tiles con la
    // marca de agua "API KEY REQUIRED". La URL ahora viene de runtimeConfig
    // (default: OpenStreetMap). Si `useTileConfig()` devolviera vacío no se
    // cargaría ningún tile y este assert fallaría igual.
    // (Si cambias el proveedor vía NUXT_PUBLIC_MAP_TILE_URL, actualiza el regex.)
    await expect(
      page.locator('.leaflet-tile').first(),
      'el mapa no cargó tiles de OpenStreetMap (runtimeConfig.public.mapTileUrl)',
    ).toHaveAttribute(
      'src',
      /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png/,
      { timeout: 20_000 },
    )
  })

  test('logout vuelve a /login', async ({ page }) => {
    await login(page, DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)
    await expect(page).toHaveURL(/\/dashboard/)

    await page.getByRole('button', { name: 'Salir' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
})
