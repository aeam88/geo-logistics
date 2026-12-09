import { getRedis, telemetryChannel, withTimeout, type TelemetryEvent } from "./redis";

export interface TelemetryData {
  driverId: string;
  lat: number;
  lng: number;
  status: "idle" | "en_ruta" | "offline";
  vehiclePlate: string;
}

export type TelemetryListener = (data: TelemetryData) => void | Promise<void>;

const listeners = new Set<TelemetryListener>();

const PUBLISH_TIMEOUT_MS = 3000;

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
  emitTelemetry(data);

  const redis = getRedis();
  if (!redis) return;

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
