import { describe, it, expect, afterEach } from "vitest";
import {
  getRedis,
  isRedisConfigured,
  telemetryChannel,
  parseTelemetryEvent,
  withTimeout,
} from "../server/utils/redis";

describe("Redis utils", () => {
  const ORIGINAL_URL = process.env.UPSTASH_REDIS_REST_URL;
  const ORIGINAL_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

  const setEnv = (url?: string, token?: string) => {
    if (url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = url;
    if (token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = token;
  };

  afterEach(() => {
    if (ORIGINAL_URL === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = ORIGINAL_URL;
    if (ORIGINAL_TOKEN === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = ORIGINAL_TOKEN;
  });

  describe("getRedis / isRedisConfigured", () => {
    it("devuelve null sin credenciales (modo local / tests)", () => {
      setEnv(undefined, undefined);
      expect(getRedis()).toBeNull();
      expect(isRedisConfigured()).toBe(false);
    });

    it("devuelve null si falta solo un valor", () => {
      setEnv("https://example.upstash.io", undefined);
      expect(getRedis()).toBeNull();
      expect(isRedisConfigured()).toBe(false);
    });

    it("devuelve un cliente con URL y token", () => {
      setEnv("https://example.upstash.io", "token-123");
      const client = getRedis();
      expect(client).not.toBeNull();
      expect(isRedisConfigured()).toBe(true);
    });
  });

  describe("telemetryChannel", () => {
    it("aisla el canal por organización", () => {
      expect(telemetryChannel("org-1")).toBe("telemetry:org:org-1");
    });

    it("usa un canal neutro sin organización", () => {
      expect(telemetryChannel(null)).toBe("telemetry:org:default");
    });
  });

  describe("parseTelemetryEvent", () => {
    const valid = {
      driverId: "drv-1",
      lat: -33.4,
      lng: -70.6,
      status: "en_ruta",
      vehiclePlate: "AA-11-BB",
      organizationId: "org-1",
      publishedAt: 123,
    };

    it("acepta un payload válido", () => {
      expect(parseTelemetryEvent(JSON.stringify(valid))).toEqual(valid);
    });

    it("rechaza JSON corrupto", () => {
      expect(parseTelemetryEvent("esto no es json")).toBeNull();
      expect(parseTelemetryEvent("")).toBeNull();
    });

    it("rechaza JSON que no sea un objeto", () => {
      expect(parseTelemetryEvent('"hola"')).toBeNull();
      expect(parseTelemetryEvent("42")).toBeNull();
      expect(parseTelemetryEvent("null")).toBeNull();
    });

    it("rechaza payloads incompletos o con tipos incorrectos", () => {
      expect(parseTelemetryEvent(JSON.stringify({ driverId: "drv-1" }))).toBeNull();
      expect(
        parseTelemetryEvent(JSON.stringify({ ...valid, lat: "no-numero" }))
      ).toBeNull();
      expect(
        parseTelemetryEvent(JSON.stringify({ ...valid, driverId: 99 }))
      ).toBeNull();
    });
  });

  describe("withTimeout", () => {
    it("resuelve si la promesa llega a tiempo", async () => {
      await expect(withTimeout(Promise.resolve("ok"), 1000, "test")).resolves.toBe(
        "ok"
      );
    });

    it("rechaza si supera el tiempo máximo", async () => {
      const never = new Promise(() => {});
      await expect(withTimeout(never, 20, "test")).rejects.toThrow(
        "test: timeout de 20ms"
      );
    });

    it("propaga el error original si la promesa falla", async () => {
      await expect(
        withTimeout(Promise.reject(new Error("fallo real")), 1000, "test")
      ).rejects.toThrow("fallo real");
    });
  });
});
