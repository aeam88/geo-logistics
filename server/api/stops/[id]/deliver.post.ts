import { z } from "zod";
import { db } from "../../../db";
import { deliveryEvidences, deliveryStops, orders } from "../../../db/schema";
import { requireDriver, sanitizeZodError } from "../../../utils/guards";
import { loadAuthorizedStop } from "../../../utils/stopAccess";
import { logAudit } from "../../../utils/audit";
import { eq, and, isNull } from "drizzle-orm";

/**
 * Límites de la evidencia (F9 punto 2).
 *
 * La foto sigue guardándose como base64 en `photoUrl` (el storage externo
 * queda para una fase posterior), pero ya **no** se acepta cualquier payload:
 * un body gigante inflaba Turso y podía tumbar la request.
 */
const MAX_PHOTO_CHARS = 1_400_000; // ≈ 1 MB de binario (base64 infla ~33%)
const MAX_SIGNATURE_CHARS = 200_000; // ≈ 150 KB
const MAX_NOTES_CHARS = 2_000;
/** Tope total del body (foto + firma) antes de leerlo entero en memoria. */
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const evidenceSchema = z.object({
  photoBase64: z.string().max(MAX_PHOTO_CHARS, "Photo too large").optional(),
  signatureData: z.string().max(MAX_SIGNATURE_CHARS, "Signature too large").optional(),
  recipientName: z.string().max(200).optional(),
  notes: z.string().max(MAX_NOTES_CHARS, "Notes too long").optional(),
});

export default defineEventHandler(async (event) => {
  const session = await requireDriver(event);

  // Rechaza bodies gigantes antes de materializarlos en memoria.
  const contentLength = Number(event.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw createError({ statusCode: 413, statusMessage: "Evidence payload too large (max 2MB)" });
  }

  const stopId = getRouterParam(event, "id");
  if (!stopId) throw createError({ statusCode: 400, statusMessage: "Missing stop id" });

  const body = await readBody(event);

  // Chequeo de tamaño ANTES de validar con Zod: no depende del código de
  // issue y responde 413 (Payload Too Large) en vez de 400.
  const photoLength = typeof body?.photoBase64 === "string" ? body.photoBase64.length : 0;
  const signatureLength = typeof body?.signatureData === "string" ? body.signatureData.length : 0;
  if (photoLength > MAX_PHOTO_CHARS || signatureLength > MAX_SIGNATURE_CHARS) {
    throw createError({ statusCode: 413, statusMessage: "Evidence payload too large (max 2MB)" });
  }

  const parseResult = evidenceSchema.safeParse(body);

  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    const tooLarge = parseResult.error.issues.some((i) => i.code === "too_big");
    throw createError({
      statusCode: tooLarge ? 413 : 400,
      statusMessage: sanitized.message,
      data: sanitized.details,
    });
  }

  const { photoBase64, signatureData, recipientName, notes } = parseResult.data;

  // Tope combinado (foto + firma): el payload total manda, no solo cada campo.
  if ((photoBase64?.length ?? 0) + (signatureData?.length ?? 0) > MAX_PHOTO_CHARS + MAX_SIGNATURE_CHARS) {
    throw createError({ statusCode: 413, statusMessage: "Evidence payload too large (max 2MB)" });
  }

  // Si no existe → 404 (antes: 200 sin persistir nada / 500 con FK violation).
  const { stop, organizationId } = await loadAuthorizedStop(session, stopId);

  const now = new Date();

  await db
    .update(deliveryStops)
    .set({
      status: "entregado",
      deliveredAt: now,
      updatedAt: now,
    })
    .where(and(eq(deliveryStops.id, stop.id), isNull(deliveryStops.deletedAt)));

  if (stop.orderId) {
    await db
      .update(orders)
      .set({ status: "entregada", updatedAt: now })
      .where(eq(orders.id, stop.orderId));
  }

  await db.insert(deliveryEvidences).values({
    id: crypto.randomUUID(),
    stopId: stop.id,
    photoUrl: photoBase64 || null,
    signatureData: signatureData || null,
    recipientName: recipientName || null,
    notes: notes || null,
    createdAt: now,
  });

  await logAudit(event, {
    organizationId,
    userId: session.userId,
    action: "deliver",
    entityType: "stop",
    entityId: stop.id,
    detail: { hasPhoto: Boolean(photoBase64), hasSignature: Boolean(signatureData) },
  });

  return {
    success: true,
    message: "Delivery completed and evidence saved",
    data: { deliveredAt: now.toISOString() },
  };
});
