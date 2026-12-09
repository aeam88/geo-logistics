import { db } from "../../db";
import { deliveryStops, drivers, routes } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { isNull, and, inArray, sql } from "drizzle-orm";
import { getCachedZones } from "../../utils/zonesCache";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const orgRoutes = await db
    .select({ id: routes.id })
    .from(routes)
    .where(and(isNull(routes.deletedAt), orgFilter(orgId, routes.organizationId)));
  const routeIds = orgRoutes.map((r) => r.id);

  const [zonesList, stopsList, driversList] = await Promise.all([
    getCachedZones(orgId),
    db
      .select()
      .from(deliveryStops)
      .where(
        routeIds.length > 0
          ? and(isNull(deliveryStops.deletedAt), inArray(deliveryStops.routeId, routeIds))
          : sql`0 = 1`
      ),
    db
      .select()
      .from(drivers)
      .where(and(isNull(drivers.deletedAt), orgFilter(orgId, drivers.organizationId))),
  ]);

  return {
    success: true,
    data: {
      zones: zonesList,
      stops: stopsList,
      drivers: driversList.map(d => ({
        id: d.id,
        userId: d.userId,
        vehiclePlate: d.vehiclePlate,
        status: d.status,
        currentLat: d.currentLat,
        currentLng: d.currentLng,
      })),
    },
  };
});
