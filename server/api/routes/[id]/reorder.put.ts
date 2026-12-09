import { z } from "zod";
import { db } from "../../../db";
import { deliveryStops, routes } from "../../../db/schema";
import { sanitizeZodError } from "../../../utils/guards";
import { requireOrgDispatcher, orgFilter } from "../../../utils/tenant";
import { logAudit } from "../../../utils/audit";
import { eq, and, inArray, isNull } from "drizzle-orm";

const reorderSchema = z.object({
  stopIds: z.array(z.string().uuid()).min(1, "At least one stop required"),
});

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const routeId = getRouterParam(event, "id");
  if (!routeId) throw createError({ statusCode: 400, statusMessage: "Missing route id" });

  const route = await db.query.routes.findFirst({
    where: and(eq(routes.id, routeId), orgFilter(orgId, routes.organizationId)),
  });
  if (!route) throw createError({ statusCode: 404, statusMessage: "Route not found" });

  const body = await readBody(event);
  const parseResult = reorderSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const { stopIds } = parseResult.data;

  const existingStops = await db
    .select({ id: deliveryStops.id })
    .from(deliveryStops)
    .where(
      and(
        eq(deliveryStops.routeId, routeId),
        inArray(deliveryStops.id, stopIds),
        isNull(deliveryStops.deletedAt)
      )
    )
    .all();

  if (existingStops.length !== stopIds.length) {
    throw createError({ statusCode: 400, statusMessage: "Some stops do not belong to this route" });
  }

  const now = new Date();
  for (let i = 0; i < stopIds.length; i++) {
    await db
      .update(deliveryStops)
      .set({ stopOrder: i + 1, updatedAt: now })
      .where(eq(deliveryStops.id, stopIds[i]!));
  }

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "update",
    entityType: "stop",
    entityId: routeId,
    detail: { reordered: stopIds.length },
  });

  return { success: true, message: "Stops reordered successfully" };
});
