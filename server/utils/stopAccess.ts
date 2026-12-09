import { eq, and, isNull } from "drizzle-orm";
import { db } from "../db";
import { deliveryStops, drivers, routes } from "../db/schema";
import type { SessionContext } from "./guards";

type StopRow = typeof deliveryStops.$inferSelect;

/**
 * Carga una parada exigiendo que el usuario tenga derecho a tocarla.
 *
 * Reglas (F9):
 *  - parada inexistente o borrada → **404** (nunca 500 por FK ni 200 falso);
 *  - conductor: solo sus propias rutas;
 *  - admin: su propia organización;
 *  - bypass de desarrollo (sin sesión): sin alcance que comprobar.
 *
 * Se responde 404 y no 403 para no revelar que la parada existe en otra
 * empresa.
 *
 * Devuelve la parada y la organización a la que pertenece (para el audit log).
 */
export async function loadAuthorizedStop(
  session: SessionContext,
  stopId: string
): Promise<{ stop: StopRow; organizationId: string | null }> {
  const stop = await findStop(stopId);
  if (!stop) {
    throw createError({ statusCode: 404, statusMessage: "Stop not found" });
  }

  if (session.isDevBypass) return { stop, organizationId: null };

  const driver = await db.query.drivers.findFirst({
    where: eq(drivers.userId, session.userId),
  });
  if (!driver) {
    throw createError({ statusCode: 404, statusMessage: "Stop not found" });
  }

  const route = stop.routeId
    ? await db.query.routes.findFirst({ where: eq(routes.id, stop.routeId) })
    : null;

  const isOwnRoute = Boolean(route && route.driverId === driver.id);
  const isAdminOfOrg =
    session.role === "admin" &&
    Boolean(route && route.organizationId && route.organizationId === driver.organizationId);

  if (!route || (!isOwnRoute && !isAdminOfOrg)) {
    throw createError({ statusCode: 404, statusMessage: "Stop not found" });
  }

  return { stop, organizationId: route.organizationId ?? driver.organizationId ?? null };
}

async function findStop(stopId: string) {
  return db.query.deliveryStops.findFirst({
    where: and(eq(deliveryStops.id, stopId), isNull(deliveryStops.deletedAt)),
  });
}
