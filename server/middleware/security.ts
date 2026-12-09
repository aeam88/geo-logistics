import { defineEventHandler, setHeader, setResponseStatus } from "h3";

/**
 * Cabeceras de seguridad (F9).
 *
 * CORS:
 *  - Antes: `Access-Control-Allow-Origin: *` **junto con**
 *    `Access-Control-Allow-Credentials: true`, combinación inválida que los
 *    navegadores rechazan (y que, forzada, permitiría leer respuestas
 *    autenticadas desde cualquier sitio).
 *  - Ahora: sin `ALLOWED_ORIGIN` **no hay CORS** (mismo origen, por defecto
 *    seguro). Si se configura, se refleja solo el origen exacto pedido
 *    (`https://a.com, https://b.com`, o `*` = reflejar cualquiera), que sí es
 *    válido con credenciales.
 *  - El origen también debe cuadrar con `BETTER_AUTH_URL` (Better Auth valida
 *    el header `Origin`), así que el CORS solo abre la puerta a orígenes
 *    explícitos.
 *
 * CSP:
 *  - `frame-ancestors 'none'` + `X-Frame-Options: DENY` (clickjacking),
 *    `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
 *  - Los tiles del mapa son configurables (`NUXT_PUBLIC_MAP_TILE_URL`), así
 *    que su origen se calcula en runtime.
 */
const ALLOWED_METHODS = "GET, POST, PUT, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Content-Type, Authorization, x-bypass-auth";

function isDevelopment(): boolean {
  return process.env.NODE_ENV === "development";
}

/** Origen permitido para esta request, o `null` si no hay CORS que conceder. */
function resolveAllowedOrigin(origin: string | null): string | null {
  if (!origin) return null;

  const configured = (process.env.ALLOWED_ORIGIN ?? "").trim();
  // Sin configurar → sin CORS (mismo origen). `*` → se refleja el origen
  // pedido (nunca el literal `*`, que es incompatible con credenciales).
  if (!configured) return null;
  if (configured === "*") return origin;

  const allowed = configured
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return allowed.includes(origin) ? origin : null;
}

/** Origen de los tiles del mapa (configurable en runtime). */
function tileOrigin(): string | null {
  const raw =
    process.env.NUXT_PUBLIC_MAP_TILE_URL ||
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function contentSecurityPolicy(): string {
  const tiles = tileOrigin();

  // Tiles del mapa (origen derivado de la URL configurable) + avatares
  // externos que Better Auth puede guardar en `user.image`.
  const imgSources = [
    "'self'",
    "data:",
    "blob:",
    "https://lh3.googleusercontent.com",
    "https://*.gravatar.com",
  ];
  if (tiles && tiles !== "null") imgSources.push(tiles);

  const connectSources = ["'self'"];
  if (tiles && tiles !== "null") connectSources.push(tiles);

  const scriptSources = ["'self'", "'unsafe-inline'"];
  const styleSources = ["'self'", "'unsafe-inline'"];
  const fontSources = ["'self'", "data:"];

  if (isDevelopment()) {
    // Vite/HMR en desarrollo (y las fuentes de Google que usa Nuxt UI).
    scriptSources.push("'unsafe-eval'", "ws://localhost:*", "http://localhost:*");
    connectSources.push("ws://localhost:*", "http://localhost:*");
    styleSources.push("https://fonts.googleapis.com");
    fontSources.push("https://fonts.gstatic.com");
  }

  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    `style-src ${styleSources.join(" ")}`,
    `img-src ${imgSources.join(" ")}`,
    `font-src ${fontSources.join(" ")}`,
    `connect-src ${connectSources.join(" ")}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export default defineEventHandler((event) => {
  const origin = event.headers.get("origin");

  // Preflight CORS
  if (event.method === "OPTIONS") {
    setResponseStatus(event, 204);
    const allowedOrigin = resolveAllowedOrigin(origin);
    if (allowedOrigin) {
      setHeader(event, "Access-Control-Allow-Origin", allowedOrigin);
      setHeader(event, "Access-Control-Allow-Methods", ALLOWED_METHODS);
      setHeader(event, "Access-Control-Allow-Headers", ALLOWED_HEADERS);
      setHeader(event, "Access-Control-Allow-Credentials", "true");
      setHeader(event, "Access-Control-Max-Age", 86400);
      setHeader(event, "Vary", "Origin");
    }
    return "";
  }

  // Seguridad para todas las respuestas
  setHeader(event, "X-Content-Type-Options", "nosniff");
  setHeader(event, "X-Frame-Options", "DENY");
  setHeader(event, "X-XSS-Protection", "1; mode=block");
  setHeader(event, "Referrer-Policy", "strict-origin-when-cross-origin");
  setHeader(event, "Content-Security-Policy", contentSecurityPolicy());

  // CORS en respuestas de API
  if (event.path?.startsWith("/api/")) {
    const allowedOrigin = resolveAllowedOrigin(origin);
    if (allowedOrigin) {
      setHeader(event, "Access-Control-Allow-Origin", allowedOrigin);
      setHeader(event, "Access-Control-Allow-Credentials", "true");
      setHeader(event, "Vary", "Origin");
    }
  }
});
