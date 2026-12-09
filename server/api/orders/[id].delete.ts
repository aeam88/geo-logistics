import { db } from "../../db";
import { orders } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing order id" });

  const order = await db.query.orders.findFirst({
    where: and(eq(orders.id, id), orgFilter(orgId, orders.organizationId), isNull(orders.deletedAt)),
  });
  if (!order) throw createError({ statusCode: 404, statusMessage: "Order not found" });

  await db
    .update(orders)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(orders.id, id), orgFilter(orgId, orders.organizationId), isNull(orders.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "delete",
    entityType: "order",
    entityId: id,
  });

  return { success: true, message: "Order soft-deleted" };
});
