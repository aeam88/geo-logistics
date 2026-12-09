import { z } from "zod";
import { db } from "../../db";
import { routes } from "../../db/schema";
import { sanitizeZodError } from "../../utils/guards";
import { requireOrgDispatcher } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";

const routeSchema = z.object({
  driverId: z.string().min(1, "Driver is required"),
  zoneId: z.string().min(1, "Zone is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  optimizedDistanceKm: z.number().nullable().optional(),
  estimatedDurationMins: z.number().int().nullable().optional(),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);
  const parseResult = routeSchema.safeParse(body);

  if (!parseResult.success) {
    console.error("ZOD VALIDATION ERROR:", parseResult.error.format());
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const id = crypto.randomUUID();
  const now = new Date();

  await db.insert(routes).values({
    id,
    ...parseResult.data,
    organizationId: orgId,
    status: "pendiente",
    createdAt: now,
    updatedAt: now,
  });

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "create",
    entityType: "route",
    entityId: id,
    detail: { date: parseResult.data.date, driverId: parseResult.data.driverId },
  });

  return { success: true, data: { id } };
});
