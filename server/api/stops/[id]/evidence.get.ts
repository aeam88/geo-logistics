import { db } from "../../../db";
import { deliveryEvidences, deliveryStops, routes } from "../../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../../utils/tenant";
import { eq, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const stopId = getRouterParam(event, "id");
  if (!stopId) throw createError({ statusCode: 400, statusMessage: "Missing stop id" });

  const evidences = await db
    .select({
      id: deliveryEvidences.id,
      photoUrl: deliveryEvidences.photoUrl,
      signatureData: deliveryEvidences.signatureData,
      recipientName: deliveryEvidences.recipientName,
      notes: deliveryEvidences.notes,
      createdAt: deliveryEvidences.createdAt,
    })
    .from(deliveryEvidences)
    .innerJoin(deliveryStops, eq(deliveryEvidences.stopId, deliveryStops.id))
    .innerJoin(routes, eq(deliveryStops.routeId, routes.id))
    .where(and(eq(deliveryEvidences.stopId, stopId), orgFilter(orgId, routes.organizationId)))
    .all();

  return { success: true, data: evidences };
});
