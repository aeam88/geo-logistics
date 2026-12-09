
import { db } from "../../db/index";
import { deliveryStops, routes } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { eq, and, sql } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const query = getQuery(event);
  const centerLat = parseFloat(query.lat as string);
  const centerLng = parseFloat(query.lng as string);
  const maxRadiusKm = parseFloat(query.radius as string) || 5;

  if (!centerLat || !centerLng) {
    throw createError({ statusCode: 400, message: "Missing latitude or longitude" });
  }

  const distanceSql = sql<number>`(
    6371 * acos(
      cos(radians(${centerLat})) * cos(radians(${deliveryStops.lat})) *
      cos(radians(${deliveryStops.lng}) - radians(${centerLng})) +
      sin(radians(${centerLat})) * sin(radians(${deliveryStops.lat}))
    )
  )`;

  const nearbyStops = await db
    .select({
      id: deliveryStops.id,
      clientName: deliveryStops.clientName,
      address: deliveryStops.address,
      lat: deliveryStops.lat,
      lng: deliveryStops.lng,
      distance: distanceSql,
    })
    .from(deliveryStops)
    .innerJoin(routes, eq(deliveryStops.routeId, routes.id))
    .where(and(orgFilter(orgId, routes.organizationId), sql`${distanceSql} <= ${maxRadiusKm}`))
    .orderBy(distanceSql)
    .limit(50);

  return nearbyStops;
});