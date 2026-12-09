import { describe, it, expect, vi, afterEach } from "vitest";
import {
  registerTelemetryListener,
  unregisterTelemetryListener,
  emitTelemetry,
  publishTelemetry,
} from "../server/utils/telemetry";
import type { TelemetryData } from "../server/utils/telemetry";
import { getRedis } from "../server/utils/redis";

// Se mockea solo `getRedis` para poder simular Redis (o su ausencia) sin red.
vi.mock("../server/utils/redis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/utils/redis")>();
  return { ...actual, getRedis: vi.fn(() => null) };
});

describe("Telemetry Bus", () => {
  const sampleData: TelemetryData = {
    driverId: "drv-123",
    lat: -33.456,
    lng: -70.648,
    status: "en_ruta",
    vehiclePlate: "FL-99-PT",
  };

  it("registers and receives telemetry events", () => {
    const listener = vi.fn();
    registerTelemetryListener(listener);

    emitTelemetry(sampleData);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(sampleData);

    unregisterTelemetryListener(listener);
  });

  it("does not call unregistered listeners", () => {
    const listener = vi.fn();
    registerTelemetryListener(listener);
    unregisterTelemetryListener(listener);

    emitTelemetry(sampleData);

    expect(listener).not.toHaveBeenCalled();
  });

  it("handles async listeners without blocking", async () => {
    const asyncListener = vi.fn().mockResolvedValue(undefined);
    registerTelemetryListener(asyncListener);

    emitTelemetry(sampleData);

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(asyncListener).toHaveBeenCalledTimes(1);

    unregisterTelemetryListener(asyncListener);
  });

  it("catches errors in listeners without crashing", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const badListener = vi.fn().mockImplementation(() => {
      throw new Error("Boom");
    });

    registerTelemetryListener(badListener);
    emitTelemetry(sampleData);

    expect(badListener).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith(
      "[Telemetry Engine] Error executing listener:",
      expect.any(Error)
    );

    unregisterTelemetryListener(badListener);
    consoleSpy.mockRestore();
  });

  it("supports multiple listeners simultaneously", () => {
    const listenerA = vi.fn();
    const listenerB = vi.fn();

    registerTelemetryListener(listenerA);
    registerTelemetryListener(listenerB);

    emitTelemetry(sampleData);

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);

    unregisterTelemetryListener(listenerA);
    unregisterTelemetryListener(listenerB);
  });
});

describe("publishTelemetry (bus local + Redis)", () => {
  const sampleData: TelemetryData = {
    driverId: "drv-123",
    lat: -33.456,
    lng: -70.648,
    status: "en_ruta",
    vehiclePlate: "FL-99-PT",
  };

  it("sin Redis configurado entrega solo por el bus local", async () => {
    vi.mocked(getRedis).mockReturnValue(null);
    const listener = vi.fn();
    registerTelemetryListener(listener);

    await publishTelemetry("org-1", sampleData);

    expect(listener).toHaveBeenCalledTimes(1);
    // El bus local recibe el evento ya etiquetado con su organización (F9):
    // es lo que permite filtrar por tenant en el SSE.
    expect(listener).toHaveBeenCalledWith({ ...sampleData, organizationId: "org-1" });
    unregisterTelemetryListener(listener);
  });

  it("con Redis publica en el canal de la organización", async () => {
    const publish = vi.fn().mockResolvedValue(1);
    vi.mocked(getRedis).mockReturnValue({ publish } as unknown as ReturnType<typeof getRedis>);
    const listener = vi.fn();
    registerTelemetryListener(listener);

    await publishTelemetry("org-1", sampleData);

    // El bus local sigue funcionando (latencia 0 para la misma instancia)
    expect(listener).toHaveBeenCalledTimes(1);

    expect(publish).toHaveBeenCalledTimes(1);
    const [channel, payload] = publish.mock.calls[0]!;
    expect(channel).toBe("telemetry:org:org-1");

    const parsed = JSON.parse(payload as string);
    expect(parsed).toMatchObject({
      driverId: "drv-123",
      lat: -33.456,
      lng: -70.648,
      status: "en_ruta",
      organizationId: "org-1",
    });
    expect(typeof parsed.publishedAt).toBe("number");

    unregisterTelemetryListener(listener);
  });

  it("un fallo de Redis no interrumpe el bus local", async () => {
    const publish = vi.fn().mockRejectedValue(new Error("redis caido"));
    vi.mocked(getRedis).mockReturnValue({ publish } as unknown as ReturnType<typeof getRedis>);
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const listener = vi.fn();
    registerTelemetryListener(listener);

    // driverId propio: el corte de publicación es por conductor
    const data: TelemetryData = { ...sampleData, driverId: "drv-redis-fail" };

    await expect(publishTelemetry(null, data)).resolves.toBeUndefined();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith(
      "[Telemetry] No se pudo publicar en Redis:",
      "redis caido"
    );

    unregisterTelemetryListener(listener);
    consoleSpy.mockRestore();
  });
});

describe("publishTelemetry — corte de comandos (plan free de Upstash)", () => {
  const base: TelemetryData = {
    driverId: "drv-throttle",
    lat: -33.4,
    lng: -70.6,
    status: "en_ruta",
    vehiclePlate: "T-01",
  };

  const ORIGINAL_INTERVAL = process.env.TELEMETRY_PUBLISH_INTERVAL_MS;
  const mockPublish = () => {
    const publish = vi.fn().mockResolvedValue(1);
    vi.mocked(getRedis).mockReturnValue({
      publish,
    } as unknown as ReturnType<typeof getRedis>);
    return publish;
  };

  afterEach(() => {
    if (ORIGINAL_INTERVAL === undefined) delete process.env.TELEMETRY_PUBLISH_INTERVAL_MS;
    else process.env.TELEMETRY_PUBLISH_INTERVAL_MS = ORIGINAL_INTERVAL;
  });

  it("publica como máximo una vez por conductor dentro de la ventana", async () => {
    process.env.TELEMETRY_PUBLISH_INTERVAL_MS = "200";
    const publish = mockPublish();
    const driverId = "drv-ventana";

    await publishTelemetry("org-1", { ...base, driverId, lat: -33.1 });
    await publishTelemetry("org-1", { ...base, driverId, lat: -33.2 });
    expect(publish).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => setTimeout(resolve, 250));

    await publishTelemetry("org-1", { ...base, driverId, lat: -33.3 });
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it("publica siempre al cambiar de estado, aunque sea dentro de la ventana", async () => {
    process.env.TELEMETRY_PUBLISH_INTERVAL_MS = "60000";
    const publish = mockPublish();
    const driverId = "drv-estado";

    await publishTelemetry("org-1", { ...base, driverId, status: "en_ruta" });
    await publishTelemetry("org-1", { ...base, driverId, status: "idle" });
    await publishTelemetry("org-1", { ...base, driverId, status: "offline" });

    expect(publish).toHaveBeenCalledTimes(3);
  });

  it("el bus local no se recorta (cuesta cero comandos)", async () => {
    process.env.TELEMETRY_PUBLISH_INTERVAL_MS = "60000";
    const publish = mockPublish();
    const listener = vi.fn();
    registerTelemetryListener(listener);
    const driverId = "drv-local";

    await publishTelemetry("org-1", { ...base, driverId, lat: -33.1 });
    await publishTelemetry("org-1", { ...base, driverId, lat: -33.2 });
    await publishTelemetry("org-1", { ...base, driverId, lat: -33.3 });

    expect(listener).toHaveBeenCalledTimes(3);
    expect(publish).toHaveBeenCalledTimes(1);

    unregisterTelemetryListener(listener);
  });

  it("TELEMETRY_PUBLISH_INTERVAL_MS=0 desactiva el corte", async () => {
    process.env.TELEMETRY_PUBLISH_INTERVAL_MS = "0";
    const publish = mockPublish();
    const driverId = "drv-sin-corte";

    await publishTelemetry("org-1", { ...base, driverId, lat: -33.1 });
    await publishTelemetry("org-1", { ...base, driverId, lat: -33.2 });
    await publishTelemetry("org-1", { ...base, driverId, lat: -33.3 });

    expect(publish).toHaveBeenCalledTimes(3);
  });
});
