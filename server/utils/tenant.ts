import type { H3Event } from "h3";
import {
  requireDispatcher,
  requireAdmin,
  type SessionContext,
} from "./guards";

export { requireOrg, orgFilter } from "../lib/orgScope";

/**
 * Capa de acceso multi-tenant (F9).
 *
 * Regla única para TODOS los endpoints con datos de la organización:
 *
 *   const { organizationId } = await requireOrgDispatcher(event);
 *   ...
 *   .where(and(orgFilter(organizationId, routes.organizationId), ...))
 *
 * - `requireOrg*` exige `organizationId`: una sesión real sin organización
 *   recibe **403** (antes cualquier usuario sin org leía datos de todas las
 *   empresas, porque `orgFilter()` devolvía `undefined` y la query corría sin
 *   `WHERE organization_id`).
 * - La única excepción es el **bypass de desarrollo** (`x-bypass-auth` en
 *   `NODE_ENV=development`), que no tiene organización y sigue viendo todo
 *   para no romper el flujo local sin login. `orgFilter()` solo devuelve
 *   `undefined` en desarrollo; en producción lanza 403 (fail-closed).
 *
 * Las pruebas unitarias importan `lib/orgScope` (sin la cadena guards→auth).
 */
import { requireOrg } from "../lib/orgScope";

/** Igual que `requireDispatcher()`, pero exigiendo además la organización. */
export async function requireOrgDispatcher(
  event: H3Event
): Promise<{ session: SessionContext; organizationId: string | null }> {
  const session = await requireDispatcher(event);
  return { session, organizationId: requireOrg(session) };
}

/** Igual que `requireAdmin()`, pero exigiendo además la organización. */
export async function requireOrgAdmin(
  event: H3Event
): Promise<{ session: SessionContext; organizationId: string | null }> {
  const session = await requireAdmin(event);
  return { session, organizationId: requireOrg(session) };
}
