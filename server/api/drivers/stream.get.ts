import { createEventStream, setHeaders } from "h3";
import { requireOrgDispatcher } from "../../utils/tenant";
import { applyRateLimit } from "../../utils/rateLimit";
import {
  getRedis,
  parseTelemetryEvent,
  telemetryChannel,
} from "../../utils/redis";
import {
  registerTelemetryListener,
  unregisterTelemetryListener,
  type TelemetryData,
} from "../../utils/telemetry";

type RedisClient = NonNullable<ReturnType<typeof getRedis>>;
type TelemetrySubscriber = ReturnType<RedisClient["subscribe"]>;

/** Mantiene viva la conexión frente a proxies que cortan requests inactivos. */
const HEARTBEAT_MS = 25_000;
/** Cuántos mensajes recientes se recuerdan para descartar duplicados. */
const MAX_SEEN_KEYS = 200;
const RESUBSCRIBE_BASE_MS = 1000;
const RESUBSCRIBE_MAX_MS = 30_000;

/**
 * Stream SSE de telemetría para despachadores.
 *
 * Dos fuentes, con deduplicación:
 *  1. Bus local del proceso (latencia ~0 para los conectados a esta instancia).
 *  2. Redis pub/sub (necesario en producción: el GPS de un conductor puede
 *     llegar a otra instancia serverless distinta de la que sirve el SSE).
 *
 * Sin Redis configurado queda exactamente el comportamiento anterior (solo
 * bus local), que es lo que usan los tests unitarios.
 */
export default defineEventHandler(async (event) => {
  await applyRateLimit(event, { maxRequests: 5, windowMs: 10000, keyPrefix: "sse" });

  const { organizationId } = await requireOrgDispatcher(event);

  setHeaders(event, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const eventStream = createEventStream(event);
  let closed = false;
  let subscriber: TelemetrySubscriber | null = null;
  let resubscribeTimer: ReturnType<typeof setTimeout> | null = null;
  let resubscribeAttempts = 0;

  // El mismo update llega por el bus local y por Redis (somos a la vez
  // publicador y suscriptor): se descarta el segundo con la misma clave.
  const seen = new Set<string>();

  const pushUpdate = (data: TelemetryData) => {
    if (closed) return;

    // El bus local es de proceso: sin este filtro un despachador vería el GPS
    // de flotas de otras organizaciones que publican en la misma instancia.
    if (organizationId !== null && data.organizationId !== organizationId) return;

    const key = `${data.driverId}|${data.lat}|${data.lng}|${data.status}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > MAX_SEEN_KEYS) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }

    // Formato que espera el cliente: { type, payload } en el evento con nombre.
    void eventStream
      .push({
        event: "telemetry-update",
        data: JSON.stringify({ type: "telemetry-update", payload: data }),
      })
      .catch((err) => console.error("[SSE] No se pudo enviar telemetry-update:", err));
  };

  const scheduleResubscribe = () => {
    if (closed || !getRedis()) return;
    resubscribeAttempts += 1;
    const delay = Math.min(
      RESUBSCRIBE_BASE_MS * 2 ** (resubscribeAttempts - 1),
      RESUBSCRIBE_MAX_MS
    );
    resubscribeTimer = setTimeout(() => {
      resubscribeTimer = null;
      attachSubscriber();
    }, delay);
  };

  const attachSubscriber = () => {
    const redis = getRedis();
    if (closed || !redis || subscriber) return;

    try {
      const channel = telemetryChannel(organizationId);
      const sub = redis.subscribe<string>(channel);

      sub.on("subscribe", () => {
        resubscribeAttempts = 0;
      });

      sub.on("message", ({ message }) => {
        const parsed = parseTelemetryEvent(message);
        if (parsed) pushUpdate(parsed);
      });

      sub.on("error", (err) => {
        if (closed) return;
        console.error(
          "[SSE] Suscripción Redis interrumpida, reintentando:",
          err instanceof Error ? err.message : err
        );
        subscriber = null;
        void sub.unsubscribe().catch(() => {});
        scheduleResubscribe();
      });

      subscriber = sub;
    } catch (err) {
      console.error(
        "[SSE] No se pudo suscribir a Redis:",
        err instanceof Error ? err.message : err
      );
      scheduleResubscribe();
    }
  };

  // ── Fuente 1: bus local ──
  registerTelemetryListener(pushUpdate);

  // ── Fuente 2: Redis pub/sub (solo si hay credenciales) ──
  attachSubscriber();

  // ── Heartbeat ──
  const heartbeat = setInterval(() => {
    if (closed) return;
    void eventStream
      .push({ data: JSON.stringify({ type: "ping", ts: Date.now() }) })
      .catch(() => {});
  }, HEARTBEAT_MS);

  const cleanup = async () => {
    if (closed) return;
    closed = true;

    clearInterval(heartbeat);
    if (resubscribeTimer) {
      clearTimeout(resubscribeTimer);
      resubscribeTimer = null;
    }
    unregisterTelemetryListener(pushUpdate);

    if (subscriber) {
      const sub = subscriber;
      subscriber = null;
      try {
        await sub.unsubscribe();
      } catch {
        // la conexión ya estaba cerrada
      }
    }
  };

  eventStream.onClosed(() => {
    void cleanup();
  });

  // Bienvenida inmediata: sin este primer byte el navegador no dispara `onopen`
  // hasta el heartbeat (25s), lo que retrasa la UI y puede hacer que un proxy
  // corte la conexión por inactividad.
  void eventStream
    .push({ data: JSON.stringify({ type: "connected", organizationId }) })
    .catch(() => {});

  return eventStream.send();
});
