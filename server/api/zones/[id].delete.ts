import { db } from "../../db";
import { dispatchZones } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";
import { invalidateZonesCache } from "../../utils/zonesCache";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing zone id" });

  const zone = await db.query.dispatchZones.findFirst({
    where: and(
      eq(dispatchZones.id, id),
      orgFilter(orgId, dispatchZones.organizationId),
      isNull(dispatchZones.deletedAt)
    ),
  });
  if (!zone) throw createError({ statusCode: 404, statusMessage: "Zone not found" });

  await db
    .update(dispatchZones)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(dispatchZones.id, id), orgFilter(orgId, dispatchZones.organizationId), isNull(dispatchZones.deletedAt)));

  invalidateZonesCache();

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "delete",
    entityType: "zone",
    entityId: id,
  });

  return { success: true, message: "Zone soft-deleted" };
});
