import { auth } from "../../utils/auth";
import { applyRateLimit } from "../../utils/rateLimit";

/**
 * Endpoints que comprueban credenciales → los que hay que proteger contra
 * fuerza bruta. El resto del catch-all (get-session, sign-out, refresh) tiene
 * tráfico legítimo y frecuente (el plugin de refresh consulta cada 5 min por
 * cliente) y no se limita para no romper la sesión.
 */
const CREDENTIAL_PATHS = [
  /\/sign-in(\/|$|\?)/,
  /\/sign-up(\/|$|\?)/,
  /\/forget-password(\/|$|\?)/,
  /\/reset-password(\/|$|\?)/,
  /\/change-password(\/|$|\?)/,
];

function intEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export default defineEventHandler(async (event) => {
  const path = event.path || "";

  if (CREDENTIAL_PATHS.some((pattern) => pattern.test(path))) {
    await applyRateLimit(event, {
      maxRequests: intEnv("AUTH_RATE_LIMIT_MAX", 30),
      windowMs: intEnv("AUTH_RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
      keyPrefix: "auth",
    });
  }

  // `toWebRequest` (con body) es correcto aquí: `auth.handler` necesita leer
  // el payload de sign-in/sign-up. No vale `sessionRequest()` de guards.
  return auth.handler(toWebRequest(event));
});
