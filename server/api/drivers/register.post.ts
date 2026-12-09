import { z } from "zod";
import { db } from "../../db";
import { drivers } from "../../db/schema";
import { requireSession, sanitizeZodError } from "../../utils/guards";
import { logAudit } from "../../utils/audit";
import { eq } from "drizzle-orm";

const registerSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
  vehiclePlate: z.string().min(1, "Vehicle plate is required"),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);

  // Este endpoint era público: cualquiera podía crear un perfil de conductor
  // para cualquier userId. Ahora exige sesión y solo permite registrarse a
  // uno mismo (los admins pueden crear perfiles para otros).
  const session = await requireSession(event);

  const parseResult = registerSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const { userId, vehiclePlate } = parseResult.data;

  if (userId !== session.userId && session.role !== "admin") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden: you can only register your own driver profile",
    });
  }

  const existing = await db.query.drivers.findFirst({
    where: eq(drivers.userId, userId),
  });

  if (existing) {
    return { success: true, data: existing, message: "Driver profile already exists" };
  }

  const id = crypto.randomUUID();

  await db.insert(drivers).values({
    id,
    userId,
    // Hereda la organización del usuario: si no, el conductor quedaría
    // invisible para el despachador de su propia empresa.
    organizationId: session.organizationId,
    vehiclePlate,
    status: "idle",
    updatedAt: new Date(),
  });

  await logAudit(event, {
    organizationId: session.organizationId,
    userId: session.userId,
    action: "create",
    entityType: "driver",
    entityId: id,
    detail: { vehiclePlate },
  });

  return { success: true, data: { id }, message: "Driver profile created" };
});
