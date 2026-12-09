import type { H3Event } from "h3";
import { db } from "../db";
import { auditLogs } from "../db/schema";

export interface AuditEntry {
  organizationId?: string | null;
  userId?: string | null;
  /** Qué pasó: `create`, `update`, `delete`, `assign`, `deliver`, `fail`... */
  action: string;
  /** Sobre qué: `route`, `order`, `client`, `vehicle`, `zone`, `stop`... */
  entityType: string;
  entityId?: string | null;
  /** Datos de contexto (nunca contraseñas ni payloads completos). */
  detail?: Record<string, unknown> | null;
}

/**
 * Escribe una fila en `audit_logs`.
 *
 * **Nunca** lanza: un fallo de auditoría no debe tumbar la operación que
 * acaba de ocurrir (se loguea a consola y sigue).
 */
export async function logAudit(event: H3Event | null, entry: AuditEntry): Promise<void> {
  try {
    const headers = event?.headers;
    const forwardedFor = headers?.get("x-forwarded-for");
    const ip =
      forwardedFor?.split(",")[0]?.trim() ||
      headers?.get("x-real-ip") ||
      null;

    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      organizationId: entry.organizationId ?? null,
      userId: entry.userId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      detail: entry.detail ? JSON.stringify(entry.detail).slice(0, 2000) : null,
      ip,
      userAgent: headers?.get("user-agent")?.slice(0, 300) ?? null,
      createdAt: new Date(),
    });
  } catch (err) {
    console.error(
      "[audit] No se pudo registrar la acción:",
      entry.action,
      entry.entityType,
      err instanceof Error ? err.message : err
    );
  }
}
