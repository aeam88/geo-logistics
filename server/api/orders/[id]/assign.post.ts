import { z } from "zod";
import { db } from "../../../db";
import { orders, routes } from "../../../db/schema";
import { sanitizeZodError } from "../../../utils/guards";
import { requireOrgDispatcher, orgFilter } from "../../../utils/tenant";
import { logAudit } from "../../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

const assignSchema = z.object({
  routeId: z.string().uuid(),
});

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing order id" });

  const body = await readBody(event);
  const parseResult = assignSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const order = await db.query.orders.findFirst({
    where: and(eq(orders.id, id), orgFilter(orgId, orders.organizationId), isNull(orders.deletedAt)),
  });
  if (!order) throw createError({ statusCode: 404, statusMessage: "Order not found" });

  // La ruta destino también debe ser de la organización (si no, una orden
  // podría filtrarse a la flota de otra empresa).
  const route = await db.query.routes.findFirst({
    where: and(eq(routes.id, parseResult.data.routeId), orgFilter(orgId, routes.organizationId)),
  });
  if (!route) throw createError({ statusCode: 404, statusMessage: "Route not found" });

  await db
    .update(orders)
    .set({ routeId: parseResult.data.routeId, status: "asignada", updatedAt: new Date() })
    .where(and(eq(orders.id, id), orgFilter(orgId, orders.organizationId), isNull(orders.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "assign",
    entityType: "order",
    entityId: id,
    detail: { routeId: parseResult.data.routeId },
  });

  return { success: true, message: "Order assigned to route" };
});
