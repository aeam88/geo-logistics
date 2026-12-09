import { test, expect } from '@playwright/test'
import {
  DEMO_DISPATCHER,
  DEMO_DRIVER,
  login,
  seedDemoData,
  waitForSseConnection,
} from './helpers'

/**
 * Tiempo real end-to-end (F8):
 *
 *   GPS del conductor → POST /api/drivers/update → bus local + Redis pub/sub
 *   → SSE → EventSource del navegador → tarjeta del despachador en el mapa.
 *
 * Cubre dos bugs que solo se ven en vivo:
 *  - el servidor emite el evento con nombre `telemetry-update`, que no llega a
 *    `onmessage` (por eso el cliente lo escucha por nombre);
 *  - el payload iba pelado y el cliente esperaba `{ type, payload }`.
 */
test.describe('Tiempo real (SSE)', () => {
  test.beforeAll(async () => {
    await (await seedDemoData()).dispose()
  })

  test('una actualización de GPS del conductor se refleja en el dashboard', async ({
    page,
    request,
  }) => {
    // Se registra antes de navegar para no perder el `onopen` del EventSource.
    const sseConnected = waitForSseConnection(page)

    await login(page, DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)
    await expect(page).toHaveURL(/\/dashboard/)

    const card = page.locator('div.group').filter({ hasText: 'FL-99-PT' }).first()
    await expect(card).toBeVisible()
    const coords = card.locator('span.font-mono')
    await expect(coords).toHaveText('-33.4560, -70.6480')

    // El stream debe estar ABIERTO antes de publicar: pub/sub no guarda historial.
    await sseConnected

    // El conductor publica su posición por la API real (con su propia sesión)
    const signIn = await request.post('/api/auth/sign-in/email', {
      data: { email: DEMO_DRIVER.email, password: DEMO_DRIVER.password },
    })
    expect(signIn.ok(), `sign-in devolvió ${signIn.status()}`).toBeTruthy()

    const update = await request.post('/api/drivers/update', {
      data: { lat: -33.9876, lng: -70.5555, status: 'en_ruta' },
    })
    expect(update.ok(), `update devolvió ${update.status()}`).toBeTruthy()

    // El despachador recibe el evento y la UI se actualiza sin recargar
    await expect(coords).toHaveText('-33.9876, -70.5555', { timeout: 20_000 })
  })
})
