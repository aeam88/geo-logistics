import { db } from "../../db";
import { routes } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing route id" });

  const route = await db.query.routes.findFirst({
    where: and(eq(routes.id, id), orgFilter(orgId, routes.organizationId), isNull(routes.deletedAt)),
  });
  // 404 si no existe o es de otra organización (antes devolvía 200 igual)
  if (!route) throw createError({ statusCode: 404, statusMessage: "Route not found" });

  await db
    .update(routes)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(routes.id, id), orgFilter(orgId, routes.organizationId), isNull(routes.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "delete",
    entityType: "route",
    entityId: id,
  });

  return { success: true, message: "Route deleted" };
});
