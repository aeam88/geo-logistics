import { db } from "../../db";
import { clients } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing client id" });

  const client = await db.query.clients.findFirst({
    where: and(eq(clients.id, id), orgFilter(orgId, clients.organizationId), isNull(clients.deletedAt)),
  });
  if (!client) throw createError({ statusCode: 404, statusMessage: "Client not found" });

  await db
    .update(clients)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(clients.id, id), orgFilter(orgId, clients.organizationId), isNull(clients.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "delete",
    entityType: "client",
    entityId: id,
  });

  return { success: true, message: "Client soft-deleted" };
});
