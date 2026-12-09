import { eq } from "drizzle-orm";
import type { SessionContext } from "../utils/guards";

/**
 * Alcance de tenant (F9) sin dependencias de runtime: este módulo no importa
 * `guards`/`auth`, así que se puede usar (y testear) aislado.
 *
 * Ver `tenant.ts` para el punto de entrada completo (`requireOrgDispatcher`,
 * `requireOrgAdmin`).
 */

/**
 * Devuelve la organización a filtrar, o `null` **solo** con el bypass de
 * desarrollo (`x-bypass-auth` en `NODE_ENV=development`).
 *
 * Una sesión real sin `organizationId` recibe 403: antes cualquier usuario
 * sin org leía datos de todas las empresas.
 */
export function requireOrg(session: SessionContext): string | null {
  if (session.isDevBypass) {
    console.warn(
      "[SECURITY] Bypass de desarrollo sin organización: query SIN filtro de tenant.",
      `userId=${session.userId}`
    );
    return null;
  }

  if (!session.organizationId) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden: your user has no organization assigned",
    });
  }

  return session.organizationId;
}

/**
 * Condición `column = organizationId` para usar en `.where()`.
 *
 * `null` solo puede llegar del bypass de dev (lo garantiza `requireOrg`); en
 * producción se lanza en vez de dejar la query correr sin filtro de tenant
 * (fail-closed). `and(...)` de Drizzle descarta los `undefined`, así que la
 * query queda sin esa condición únicamente en desarrollo.
 *
 * Nota: se usa la función `eq()` de Drizzle, **no** `column.eq()` (los
 * objetos columna no tienen ese método: la versión anterior lanzaba
 * `TypeError`, otra razón por la que este helper nunca se usó).
 */
export function orgFilter(organizationId: string | null, column: any) {
  if (organizationId) return eq(column, organizationId);

  if (process.env.NODE_ENV === "development") return undefined;

  throw createError({
    statusCode: 403,
    statusMessage: "Forbidden: organization scope required",
  });
}
