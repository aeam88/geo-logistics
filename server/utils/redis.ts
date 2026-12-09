import { Redis } from "@upstash/redis";

/**
 * Cliente Redis (Upstash, REST) para el bus de telemetría entre instancias.
 *
 * El SSE anterior usaba un bus en memoria (`Set` de listeners), lo que funciona
 * solo si todo corre en un único proceso. En producción (Vercel/serverless) cada
 * request puede caer en una instancia distinta: el despachador se conecta a la
 * función A y el GPS del conductor llega a la función B → el mapa nunca se
 * actualiza. Con Redis pub/sub ambas instancias hablan el mismo canal.
 *
 * - `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` no definidas →
 *   `getRedis()` devuelve `null` y el sistema queda como antes (solo bus local),
 *   que es lo que usan los tests unitarios y el desarrollo sin Redis.
 * - Se usa el SDK REST (`fetch`) en vez de un cliente TCP porque no hay
 *   conexiones que gestionar en un runtime serverless.
 */

export function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) return null;

  // automaticDeserialization: false → recibimos el string crudo y lo parseamos
  // nosotros con validación de forma (un JSON malformado no rompe el stream).
  return new Redis({ url, token, automaticDeserialization: false });
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

/**
 * Canal por organización: cada tenant solo recibe la telemetría de su flota.
 * `null` (usuarios sin organización, p. ej. el bypass de desarrollo) usa un
 * canal neutro para no romper el entorno local.
 */
export function telemetryChannel(organizationId: string | null): string {
  return `telemetry:org:${organizationId ?? "default"}`;
}

export interface TelemetryEvent {
  driverId: string;
  lat: number;
  lng: number;
  status: "idle" | "en_ruta" | "offline";
  vehiclePlate: string;
  organizationId: string | null;
  publishedAt: number;
}

/** Parsea y valida un mensaje del canal; devuelve null si está corrupto. */
export function parseTelemetryEvent(raw: string): TelemetryEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const candidate = parsed as Partial<TelemetryEvent>;

  if (
    typeof candidate.driverId !== "string" ||
    typeof candidate.lat !== "number" ||
    typeof candidate.lng !== "number" ||
    typeof candidate.status !== "string"
  ) {
    return null;
  }

  return candidate as TelemetryEvent;
}

/** Limita cuánto puede tardar Redis en publicar: el GPS del conductor no se espera. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: timeout de ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
