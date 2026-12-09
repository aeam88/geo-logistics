import { db } from "../../../db";
import { deliveryStops, orders, routes } from "../../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../../utils/tenant";
import { eq, and, isNull } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing route id" });

  // La ruta debe pertenecer a la organización del usuario (si no → 404, no
  // se filtran paradas ajenas por debajo).
  const route = await db.query.routes.findFirst({
    where: and(eq(routes.id, id), orgFilter(orgId, routes.organizationId)),
  });
  if (!route) throw createError({ statusCode: 404, statusMessage: "Route not found" });

  const stops = await db
    .select({
      id: deliveryStops.id,
      orderId: deliveryStops.orderId,
      clientName: deliveryStops.clientName,
      address: deliveryStops.address,
      lat: deliveryStops.lat,
      lng: deliveryStops.lng,
      stopOrder: deliveryStops.stopOrder,
      status: deliveryStops.status,
      timeWindowStart: deliveryStops.timeWindowStart,
      timeWindowEnd: deliveryStops.timeWindowEnd,
      deliveredAt: deliveryStops.deliveredAt,
      orderReference: orders.referenceCode,
      orderPriority: orders.priority,
    })
    .from(deliveryStops)
    .leftJoin(orders, eq(deliveryStops.orderId, orders.id))
    .where(and(eq(deliveryStops.routeId, id), isNull(deliveryStops.deletedAt)))
    .orderBy(deliveryStops.stopOrder)
    .all();

  return { success: true, data: stops };
});
