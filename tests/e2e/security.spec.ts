import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import {
  DEMO_ADMIN,
  DEMO_DISPATCHER,
  DEMO_DRIVER,
  E2E_BASE_URL,
  seedDemoData,
  uniq,
} from './helpers'

/**
 * Seguridad y multi-tenant (F9), verificado contra el servidor real:
 *
 *  1. una organización no puede leer los datos de otra (404 + lista filtrada);
 *  2. una sesión sin organización recibe 403 en los endpoints de datos;
 *  3. las cabeceras: CSP presente y sin `Access-Control-Allow-Origin: *`
 *     junto a credenciales (la combinación inválida que había antes);
 *  4. la evidencia de entrega valida tamaño (413) y una parada inexistente
 *     responde 404 (antes: 500 por FK violation / 200 falso).
 */

async function signIn(email: string, password: string): Promise<{ api: APIRequestContext; userId: string }> {
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL })
  const res = await api.post('/api/auth/sign-in/email', { data: { email, password } })
  expect(res.ok(), `sign-in devolvió ${res.status()}`).toBeTruthy()
  const body = await res.json()
  return { api, userId: body.user.id }
}

test.describe('Seguridad y multi-tenant (F9)', () => {
  test.beforeAll(async () => {
    await (await seedDemoData()).dispose()
  })

  test('una organización no puede leer los datos de otra', async () => {
    // La organización A (demo) tiene rutas
    const { api: apiA } = await signIn(DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)
    const routesA = await (await apiA.get('/api/routes')).json()
    expect(routesA.data.length, 'el seed debe crear rutas en la org A').toBeGreaterThan(0)
    const orgARouteId: string = routesA.data[0].id

    // Creamos la organización B y movemos al admin ahí (auto-asignación: es
    // la única vía que permite la API, y es la que usa el panel admin)
    const { api: apiAdmin, userId: adminId } = await signIn(DEMO_ADMIN.email, DEMO_ADMIN.password)
    expect(adminId, 'el admin debe existir en la org A').toBeTruthy()

    const created = await apiAdmin.post('/api/admin/organizations', {
      data: { name: `Empresa B ${uniq()}`, slug: `empresa-b-${uniq()}` },
    })
    expect(created.ok(), `create org devolvió ${created.status()}`).toBeTruthy()
    const orgBId = (await created.json()).data.id

    const assigned = await apiAdmin.post('/api/admin/assign-user', {
      data: { userId: adminId, organizationId: orgBId, role: 'admin' },
    })
    expect(assigned.ok(), `assign-user devolvió ${assigned.status()}`).toBeTruthy()

    // Sesión nueva: el cambio de organización debe reflejarse
    const { api: apiB } = await signIn(DEMO_ADMIN.email, DEMO_ADMIN.password)

    // Detalle de una ruta ajena → 404 (no 403, para no revelar que existe)
    const detail = await apiB.get(`/api/routes/${orgARouteId}`)
    expect(detail.status()).toBe(404)

    // La lista no incluye rutas de la organización A
    const routesB = await (await apiB.get('/api/routes')).json()
    expect(routesB.data.map((r: { id: string }) => r.id)).not.toContain(orgARouteId)

    // Un detalle ajeno tampoco se puede modificar ni borrar
    const put = await apiB.put(`/api/routes/${orgARouteId}`, { data: { status: 'completada' } })
    expect(put.status()).toBe(404)
    const del = await apiB.delete(`/api/routes/${orgARouteId}`)
    expect(del.status()).toBe(404)

    // La organización A sigue viendo sus rutas (el cambio no la rompió)
    const routesAagain = await (await apiA.get('/api/routes')).json()
    expect(routesAagain.data.map((r: { id: string }) => r.id)).toContain(orgARouteId)

    await Promise.all([apiA.dispose(), apiAdmin.dispose(), apiB.dispose()])
  })

  test('una sesión sin organización recibe 403 en los endpoints de datos', async () => {
    // Se quita la organización al dispatcher directamente en la DB de E2E
    // (no hay API para hacerlo) y se comprueba el gate multi-tenant real.
    const { createClient } = await import('@libsql/client')
    const client = createClient({ url: 'file:./e2e.db' })

    const before = await client.execute({
      sql: 'SELECT organization_id FROM user WHERE email = ?',
      args: [DEMO_DISPATCHER.email],
    })
    const originalOrgId = before.rows[0]?.organization_id as string | null
    expect(originalOrgId, 'el dispatcher demo debe tener organización').toBeTruthy()

    try {
      await client.execute({
        sql: 'UPDATE user SET organization_id = NULL WHERE email = ?',
        args: [DEMO_DISPATCHER.email],
      })

      // Sesión nueva: Better Auth lee el usuario de la DB en cada request
      const { api } = await signIn(DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)

      for (const path of ['/api/dashboard', '/api/routes', '/api/orders', '/api/drivers']) {
        const res = await api.get(path)
        expect(res.status(), `${path} debía responder 403`).toBe(403)
        expect(await res.text(), `${path} debía explicar la falta de organización`).toMatch(
          /no organization/i,
        )
      }

      await api.dispose()
    } finally {
      await client.execute({
        sql: 'UPDATE user SET organization_id = ? WHERE email = ?',
        args: [originalOrgId, DEMO_DISPATCHER.email],
      })
      client.close()
    }
  })

  test('cabeceras: CSP presente y sin CORS `*` con credenciales', async () => {
    const { api } = await signIn(DEMO_DISPATCHER.email, DEMO_DISPATCHER.password)

    const res = await api.get('/api/routes', { headers: { origin: 'https://evil.example' } })
    const headers = res.headers()

    const csp = headers['content-security-policy']
    expect(csp, 'falta Content-Security-Policy').toBeTruthy()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")

    // Sin ALLOWED_ORIGIN configurado no se concede CORS a orígenes externos
    // (antes: `*` + credenciales, combinación inválida/peligrosa)
    expect(headers['access-control-allow-origin']).toBeUndefined()
    expect(headers['access-control-allow-credentials']).toBeUndefined()

    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')

    await api.dispose()
  })

  test('evidencia de entrega: valida el tamaño y la parada inexistente da 404', async () => {
    const { api } = await signIn(DEMO_DRIVER.email, DEMO_DRIVER.password)
    const missingStopId = '00000000-0000-4000-8000-000000000000'

    // Antes devolvía 500 (FK violation) o 200 sin persistir nada
    const missing = await api.post(`/api/stops/${missingStopId}/deliver`, {
      data: { recipientName: 'Nadie' },
    })
    expect(missing.status()).toBe(404)

    const missingFail = await api.post(`/api/stops/${missingStopId}/fail`, {
      data: { reason: 'No encontré la dirección' },
    })
    expect(missingFail.status()).toBe(404)

    // Payload de foto por encima del límite → 413 (punto 2 de F9)
    const hugePhoto = 'data:image/jpeg;base64,' + 'A'.repeat(1_500_000)
    const tooLarge = await api.post(`/api/stops/${missingStopId}/deliver`, {
      data: { photoBase64: hugePhoto },
      timeout: 30_000,
    })
    expect(tooLarge.status()).toBe(413)

    await api.dispose()
  })
})
