import { z } from "zod";
import { db } from "../../db";
import { vehicles } from "../../db/schema";
import { sanitizeZodError } from "../../utils/guards";
import { requireOrgDispatcher } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";

const vehicleSchema = z.object({
  plate: z.string().min(1, "Plate is required"),
  type: z.enum(["camion", "furgon", "moto", "camioneta"]).default("furgon"),
  capacityKg: z.number().optional(),
  status: z.enum(["active", "maintenance", "retired"]).default("active"),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);
  const parseResult = vehicleSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const id = crypto.randomUUID();
  const now = new Date();

  await db.insert(vehicles).values({
    id,
    organizationId: orgId,
    plate: parseResult.data.plate,
    type: parseResult.data.type,
    capacityKg: parseResult.data.capacityKg ?? null,
    status: parseResult.data.status,
    createdAt: now,
    updatedAt: now,
  });

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "create",
    entityType: "vehicle",
    entityId: id,
    detail: { plate: parseResult.data.plate },
  });

  return { success: true, data: { id } };
});
