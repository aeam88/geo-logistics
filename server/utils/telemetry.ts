import { getRedis, telemetryChannel, withTimeout, type TelemetryEvent } from "./redis";

export interface TelemetryData {
  driverId: string;
  lat: number;
  lng: number;
  status: "idle" | "en_ruta" | "offline";
  vehiclePlate: string;
  /** Tenant del publicador: el bus local es de proceso y debe filtrar por org. */
  organizationId?: string | null;
}

export type TelemetryListener = (data: TelemetryData) => void | Promise<void>;

const listeners = new Set<TelemetryListener>();

const PUBLISH_TIMEOUT_MS = 3000;

/**
 * Publica en Redis como máximo una vez por conductor cada
 * `TELEMETRY_PUBLISH_INTERVAL_MS` (default 30s), salvo cambio de estado.
 *
 * El GPS del conductor ya llega cada 10s (throttle 50m/10s del cliente) y
 * cada `publish` cuesta 1 comando de Upstash: sin este corte, un solo conductor
 * activo se comería el plan free (500k comandos/mes) solo publicando.
 *
 * El **bus local no se recorta** (cero comandos): la misma instancia sigue
 * recibiendo todas las posiciones con latencia ~0.
 */
const publishState = new Map<string, { at: number; status: string }>();

function publishIntervalMs(): number {
  const raw = Number(process.env.TELEMETRY_PUBLISH_INTERVAL_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 30000;
}

function shouldPublishToRedis(driverId: string, status: string): boolean {
  const interval = publishIntervalMs();
  const last = publishState.get(driverId);
  const now = Date.now();

  // Cambio de estado (idle → en_ruta → offline): siempre, es barato e importante
  if (last && last.status !== status) {
    publishState.set(driverId, { at: now, status });
    return true;
  }

  if (last && now - last.at < interval) {
    return false;
  }

  publishState.set(driverId, { at: now, status });
  return true;
}

export const registerTelemetryListener = (listener: TelemetryListener) => {
  listeners.add(listener);
};

export const unregisterTelemetryListener = (listener: TelemetryListener) => {
  listeners.delete(listener);
};

export const emitTelemetry = (data: TelemetryData) => {
  for (const listener of listeners) {
    try {
      const result = listener(data);
      if (result instanceof Promise) {
        result.catch((err) => {
          console.error("[Telemetry Engine] Error in async listener:", err);
        });
      }
    } catch (err) {
      console.error("[Telemetry Engine] Error executing listener:", err);
    }
  }
};

/**
 * Publica una posición de conductor en los dos "canales":
 *
 *  1. **Bus local** (síncrono): entrega instantánea a los SSE conectados a
 *     este mismo proceso y a los tests, sin red.
 *  2. **Redis pub/sub** (best-effort): entrega a los despachadores conectados
 *     a *otras* instancias. Un fallo de Redis nunca debe tirar abajo la
 *     actualización de GPS, por eso se traga el error y se loguea.
 */
export async function publishTelemetry(
  organizationId: string | null,
  data: TelemetryData
): Promise<void> {
  emitTelemetry({ ...data, organizationId });

  const redis = getRedis();
  if (!redis) return;

  // Corte de comandos: 1 publish por conductor cada N segundos (ver arriba)
  if (!shouldPublishToRedis(data.driverId, data.status)) return;

  const event: TelemetryEvent = {
    ...data,
    organizationId,
    publishedAt: Date.now(),
  };

  try {
    await withTimeout(
      redis.publish(telemetryChannel(organizationId), JSON.stringify(event)),
      PUBLISH_TIMEOUT_MS,
      "[Telemetry] publish"
    );
  } catch (err) {
    console.error(
      "[Telemetry] No se pudo publicar en Redis:",
      err instanceof Error ? err.message : err
    );
  }
}
