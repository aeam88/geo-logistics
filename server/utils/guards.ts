import type { H3Event } from "h3";
import { auth } from "./auth";

export type UserRole = "admin" | "dispatcher" | "driver";

/**
 * Request de sesión para Better Auth.
 *
 * NO se usa `toWebRequest(event)`: esa función construye el Request con
 * `body: getRequestWebStream(event)`, lo que drena el body del request en
 * segundo plano. Si después se llama `readBody(event)` —como hacen el GPS
 * (`drivers/update`), el historial (`history/batch`) y las entregas
 * (`stops/[id]/deliver|fail`)— el stream ya terminó y la petición se cuelga
 * para siempre esperando datos que nunca llegan.
 *
 * Better Auth solo necesita headers, URL y método, así que el Request se arma
 * sin body y el stream queda intacto para `readBody()`.
 */
export function sessionRequest(event: H3Event): Request {
  return new Request(getRequestURL(event), {
    method: event.method,
    headers: event.headers,
  });
}

export interface SessionContext {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  organizationId: string | null;
  sessionToken: string;
  /**
   * `true` cuando la request no tenía sesión y se usó el bypass de desarrollo
   * (`x-bypass-auth` + `NODE_ENV=development`). Es la única vía legítima para
   * llegar con `organizationId: null` (ver `requireOrg()` en `tenant.ts`).
   */
  isDevBypass: boolean;
}

export async function requireSession(event: H3Event): Promise<SessionContext> {
  const request = sessionRequest(event);

  let session: any;
  try {
    const sessionPromise = auth.api.getSession({ headers: request.headers });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Session check timeout")), 2000)
    );
    session = await Promise.race([sessionPromise, timeoutPromise]);
  } catch (e: any) {
    if (e?.message === "Session check timeout") {
      console.warn("[guards] Session check timed out (2s). Falling back to bypass/dev mode.");
    } else {
      console.warn("[guards] Session check failed:", e?.message || e);
    }
    session = null;
  }

  if (session && session.user) {
    return {
      userId: session.user.id,
      name: session.user.name,
      email: session.user.email,
      role: session.user.role as UserRole,
      organizationId: (session.user as { organizationId?: string }).organizationId ?? null,
      sessionToken: session.session.token,
      isDevBypass: false,
    };
  }

  const bypassHeader = request.headers.get("x-bypass-auth");
  const isDevBypass =
    process.env.NODE_ENV === "development" && bypassHeader === "true";

  if (isDevBypass) {
    console.warn(
      "[SECURITY WARNING] Auth bypass used for development. Request from:",
      request.headers.get("x-forwarded-for") || "unknown"
    );
    return {
      userId: "dev_bypass_user",
      name: "Dev Bypass",
      email: "dev@localhost",
      role: "admin",
      organizationId: null,
      sessionToken: "dev_bypass_token",
      isDevBypass: true,
    };
  }

  throw createError({
    statusCode: 401,
    statusMessage: "Unauthorized: Active session required",
  });
}

export async function getOptionalSession(
  event: H3Event
): Promise<SessionContext | null> {
  try {
    return await requireSession(event);
  } catch {
    return null;
  }
}

export async function requireRole(
  event: H3Event,
  allowedRoles: UserRole[]
): Promise<SessionContext> {
  const session = await requireSession(event);

  if (!allowedRoles.includes(session.role)) {
    throw createError({
      statusCode: 403,
      statusMessage: `Forbidden: Access restricted to ${allowedRoles.join(", ")}`,
    });
  }

  return session;
}

export async function requireDriver(event: H3Event): Promise<SessionContext> {
  return requireRole(event, ["driver", "admin"]);
}
export async function requireDispatcher(
  event: H3Event
): Promise<SessionContext> {
  return requireRole(event, ["dispatcher", "admin"]);
}

export async function requireAdmin(event: H3Event): Promise<SessionContext> {
  return requireRole(event, ["admin"]);
}

export function sanitizeZodError(
  zodError: { format: () => unknown } | null
): { message: string; details: unknown } {
  if (process.env.NODE_ENV === "development") {
    return {
      message: "Validation error",
      details: zodError?.format() ?? null,
    };
  }

  return {
    message: "Invalid input data. Please check your request.",
    details: null,
  };
}
