import { z } from "zod";
import { db } from "../../db";
import { orders, clients } from "../../db/schema";
import { sanitizeZodError } from "../../utils/guards";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

const orderSchema = z.object({
  clientId: z.string().uuid(),
  referenceCode: z.string().optional(),
  itemsCount: z.number().int().min(1).default(1),
  weightKg: z.number().optional(),
  priority: z.enum(["baja", "normal", "alta", "urgente"]).default("normal"),
  notes: z.string().optional(),
  deliveryAddress: z.string().min(1, "Delivery address is required"),
  deliveryLat: z.number().min(-90).max(90).optional(),
  deliveryLng: z.number().min(-180).max(180).optional(),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { session, organizationId: orgId } = await requireOrgDispatcher(event);

  const parseResult = orderSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  // El cliente debe ser de la misma organización (si no, se crearían órdenes
  // apuntando a datos de otra empresa).
  const client = await db.query.clients.findFirst({
    where: and(
      eq(clients.id, parseResult.data.clientId),
      orgFilter(orgId, clients.organizationId),
      isNull(clients.deletedAt)
    ),
  });
  if (!client) throw createError({ statusCode: 404, statusMessage: "Client not found" });

  const id = crypto.randomUUID();
  const now = new Date();

  await db.insert(orders).values({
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
    entityType: "order",
    entityId: id,
    detail: { clientId: parseResult.data.clientId, address: parseResult.data.deliveryAddress },
  });

  return { success: true, data: { id } };
});
