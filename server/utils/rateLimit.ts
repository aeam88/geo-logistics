import type { H3Event } from "h3";
import { getRedis, withTimeout } from "./redis";

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

/**
 * Contador local (fallback). En serverless cada instancia tiene el suyo, así
 * que el límite real sería N × el configurado: por eso, si hay Redis, se usa
 * la ventana compartida de abajo y esto queda solo para cuando Redis no está
 * configurado o está caído (nunca se bloquea la app por un fallo de Redis).
 */
const rateLimitStore = new Map<string, RateLimitEntry>();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (now > entry.windowStart + 60000) {
      rateLimitStore.delete(key);
    }
  }
}, 60000);

/**
 * Ventana fija en Redis ejecutada en UNA sola llamada (EVAL): incrementa,
 * pone TTL en la primera visita de la ventana y devuelve `[contador, ttlMs]`.
 * Un comando por request en lugar de dos.
 */
const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('PTTL', KEYS[1])
return {count, ttl}
`;

/** Si Redis tarda más que esto, se usa el contador local en vez de colgar la request. */
const EVAL_TIMEOUT_MS = 3000;

export interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
  keyPrefix?: string;
  /**
   * `true` (default): ventana compartida en Redis → 1 comando por request.
   * `false`: contador local de esta instancia, 0 comandos.
   *
   * Se usa `false` en endpoints de mucho volumen (telemetría e historial GPS
   * llegan cada 10-30s por conductor: 1 EVAL por request se comería el plan
   * free de Upstash). Ahí el límite es una red de seguridad por instancia, no
   * un control de acceso: para eso está `shared: true` (auth, SSE).
   */
  shared?: boolean;
}

export async function checkRateLimit(
  event: H3Event,
  options: RateLimitOptions
): Promise<{ allowed: boolean; retryAfter: number }> {
  const clientIp =
    getRequestIP(event, { xForwardedFor: true }) || "unknown";
  const key = `${options.keyPrefix || "rl"}:${clientIp}`;

  const redis = options.shared === false ? null : getRedis();
  if (redis) {
    try {
      const result = await withTimeout(
        redis.eval<unknown[], unknown>(RATE_LIMIT_LUA, [key], [String(options.windowMs)]),
        EVAL_TIMEOUT_MS,
        "[rateLimit] eval"
      );

      const parts = Array.isArray(result) ? result : [result, options.windowMs];
      const count = Number(parts[0]);
      const ttl = Number(parts[1]);

      if (Number.isNaN(count)) {
        throw new Error(`respuesta inesperada: ${JSON.stringify(result)}`);
      }

      if (count > options.maxRequests) {
        const remainingMs = ttl > 0 ? ttl : options.windowMs;
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)),
        };
      }

      return { allowed: true, retryAfter: 0 };
    } catch (err) {
      // Redis caido o lento: degradar al contador local en vez de bloquear
      console.error(
        "[rateLimit] Redis no disponible, usando contador local:",
        err instanceof Error ? err.message : err
      );
    }
  }

  const now = Date.now();
  const entry = rateLimitStore.get(key);

  if (!entry || now > entry.windowStart + options.windowMs) {
    rateLimitStore.set(key, {
      count: 1,
      windowStart: now,
    });
    return { allowed: true, retryAfter: 0 };
  }

  if (entry.count >= options.maxRequests) {
    const retryAfter = Math.ceil(
      (entry.windowStart + options.windowMs - now) / 1000
    );
    return { allowed: false, retryAfter };
  }

  entry.count++;
  return { allowed: true, retryAfter: 0 };
}

export async function applyRateLimit(
  event: H3Event,
  options: RateLimitOptions
): Promise<void> {
  const result = await checkRateLimit(event, options);

  if (!result.allowed) {
    throw createError({
      statusCode: 429,
      statusMessage: "Too Many Requests",
      data: {
        retryAfter: result.retryAfter,
      },
    });
  }
}
