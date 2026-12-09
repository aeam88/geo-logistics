import { db } from "../../db";
import { vehicles } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing vehicle id" });

  const vehicle = await db.query.vehicles.findFirst({
    where: and(eq(vehicles.id, id), orgFilter(orgId, vehicles.organizationId), isNull(vehicles.deletedAt)),
  });
  if (!vehicle) throw createError({ statusCode: 404, statusMessage: "Vehicle not found" });

  await db
    .update(vehicles)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(vehicles.id, id), orgFilter(orgId, vehicles.organizationId), isNull(vehicles.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "delete",
    entityType: "vehicle",
    entityId: id,
  });

  return { success: true, message: "Vehicle soft-deleted" };
});
