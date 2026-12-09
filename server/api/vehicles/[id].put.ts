import { z } from "zod";
import { db } from "../../db";
import { vehicles } from "../../db/schema";
import { sanitizeZodError } from "../../utils/guards";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

const vehicleUpdateSchema = z.object({
  plate: z.string().min(1).optional(),
  type: z.enum(["camion", "furgon", "moto", "camioneta"]).optional(),
  capacityKg: z.number().optional(),
  status: z.enum(["active", "maintenance", "retired"]).optional(),
});

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, statusMessage: "Missing vehicle id" });

  const body = await readBody(event);
  const parseResult = vehicleUpdateSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const vehicle = await db.query.vehicles.findFirst({
    where: and(eq(vehicles.id, id), orgFilter(orgId, vehicles.organizationId), isNull(vehicles.deletedAt)),
  });
  if (!vehicle) throw createError({ statusCode: 404, statusMessage: "Vehicle not found" });

  const updates = Object.fromEntries(
    Object.entries(parseResult.data).filter(([_, v]) => v !== undefined)
  );

  await db
    .update(vehicles)
    .set({ ...updates, updatedAt: new Date() })
    .where(and(eq(vehicles.id, id), orgFilter(orgId, vehicles.organizationId), isNull(vehicles.deletedAt)));

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "update",
    entityType: "vehicle",
    entityId: id,
    detail: { fields: Object.keys(parseResult.data) },
  });

  return { success: true, message: "Vehicle updated" };
});
