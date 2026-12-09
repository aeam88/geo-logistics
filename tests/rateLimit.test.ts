import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkRateLimit, applyRateLimit } from "../server/utils/rateLimit";
import { getRedis } from "../server/utils/redis";

// Se mockea solo `getRedis` para poder simular Redis (o su ausencia) sin red.
vi.mock("../server/utils/redis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/utils/redis")>();
  return { ...actual, getRedis: vi.fn(() => null) };
});

vi.stubGlobal("getRequestIP", (event: any) => {
  return event.headers?.["x-forwarded-for"] || "127.0.0.1";
});

// `applyRateLimit` lanza errores de Nitro
vi.stubGlobal("createError", (opts: any) => {
  const error = new Error(opts.statusMessage) as Error & {
    statusCode?: number;
    data?: unknown;
  };
  error.statusCode = opts.statusCode;
  error.data = opts.data;
  throw error;
});

function createMockEvent(ip = "127.0.0.1"): any {
  return {
    headers: { "x-forwarded-for": ip },
  };
}

type EvalResult = [count: number, ttlMs: number];

function mockRedis(evalImpl: (...args: unknown[]) => Promise<unknown>) {
  const evalMock = vi.fn(evalImpl);
  vi.mocked(getRedis).mockReturnValue({ eval: evalMock } as unknown as ReturnType<typeof getRedis>);
  return evalMock;
}

describe("Rate Limiter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRedis).mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("contador local (sin Redis)", () => {
    it("allows first request", async () => {
      const result = await checkRateLimit(createMockEvent(), {
        maxRequests: 5,
        windowMs: 60000,
        keyPrefix: "test-allow",
      });

      expect(result.allowed).toBe(true);
      expect(result.retryAfter).toBe(0);
    });

    it("blocks after exceeding limit", async () => {
      const event = createMockEvent();

      for (let i = 0; i < 5; i++) {
        await checkRateLimit(event, {
          maxRequests: 5,
          windowMs: 60000,
          keyPrefix: "test-block",
        });
      }

      const result = await checkRateLimit(event, {
        maxRequests: 5,
        windowMs: 60000,
        keyPrefix: "test-block",
      });

      expect(result.allowed).toBe(false);
      expect(result.retryAfter).toBeGreaterThan(0);
    });

    it("uses different keys for different prefixes", async () => {
      const event = createMockEvent();

      for (let i = 0; i < 3; i++) {
        await checkRateLimit(event, { maxRequests: 3, windowMs: 60000, keyPrefix: "prefix-a" });
      }

      const result = await checkRateLimit(event, {
        maxRequests: 3,
        windowMs: 60000,
        keyPrefix: "prefix-b",
      });

      expect(result.allowed).toBe(true);
    });

    it("resets after window expires", async () => {
      const event = createMockEvent();

      for (let i = 0; i < 2; i++) {
        await checkRateLimit(event, { maxRequests: 2, windowMs: 100, keyPrefix: "test-expire" });
      }

      await new Promise((resolve) => setTimeout(resolve, 150));

      const result = await checkRateLimit(event, {
        maxRequests: 2,
        windowMs: 100,
        keyPrefix: "test-expire",
      });

      expect(result.allowed).toBe(true);
    });
  });

  describe("ventana compartida en Redis", () => {
    it("ejecuta un único EVAL por request con la clave prefijada por IP", async () => {
      const evalMock = mockRedis(async () => [1, 60000] as EvalResult);

      const result = await checkRateLimit(createMockEvent("9.9.9.9"), {
        maxRequests: 5,
        windowMs: 60000,
        keyPrefix: "auth",
      });

      expect(result).toEqual({ allowed: true, retryAfter: 0 });
      expect(evalMock).toHaveBeenCalledTimes(1);

      const [script, keys, args] = evalMock.mock.calls[0] as [string, string[], string[]];
      expect(script).toContain("INCR");
      expect(keys).toEqual(["auth:9.9.9.9"]);
      expect(args).toEqual(["60000"]);
    });

    it("bloquea cuando el contador de Redis supera el límite", async () => {
      mockRedis(async () => [6, 45000] as EvalResult);

      const result = await checkRateLimit(createMockEvent(), {
        maxRequests: 5,
        windowMs: 60000,
        keyPrefix: "telemetry",
      });

      expect(result.allowed).toBe(false);
      expect(result.retryAfter).toBe(45); // ceil(45000 / 1000)
    });

    it("no toca el contador local cuando Redis responde", async () => {
      mockRedis(async () => [1, 60000] as EvalResult);
      const event = createMockEvent();

      for (let i = 0; i < 10; i++) {
        const result = await checkRateLimit(event, {
          maxRequests: 2,
          windowMs: 60000,
          keyPrefix: "redis-only",
        });
        expect(result.allowed).toBe(true);
      }
    });

    it("degrada al contador local si Redis falla", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockRedis(async () => {
        throw new Error("redis caido");
      });

      const event = createMockEvent();
      const first = await checkRateLimit(event, {
        maxRequests: 1,
        windowMs: 60000,
        keyPrefix: "degrade",
      });
      expect(first.allowed).toBe(true);

      const second = await checkRateLimit(event, {
        maxRequests: 1,
        windowMs: 60000,
        keyPrefix: "degrade",
      });
      expect(second.allowed).toBe(false);

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it("shared: false no toca Redis (endpoints de mucho volumen)", async () => {
      const evalMock = mockRedis(async () => [1, 60000] as EvalResult);
      const event = createMockEvent();
      const opts = {
        maxRequests: 2,
        windowMs: 60000,
        keyPrefix: "telemetry-local",
        shared: false,
      };

      expect((await checkRateLimit(event, opts)).allowed).toBe(true);
      expect((await checkRateLimit(event, opts)).allowed).toBe(true);
      expect((await checkRateLimit(event, opts)).allowed).toBe(false);

      // Ni un solo comando a Redis, pero el límite local sigue aplicando
      expect(evalMock).not.toHaveBeenCalled();
    });
  });

  describe("applyRateLimit", () => {
    it("no lanza si está dentro del límite", async () => {
      await expect(
        applyRateLimit(createMockEvent(), {
          maxRequests: 5,
          windowMs: 60000,
          keyPrefix: "apply-ok",
        })
      ).resolves.toBeUndefined();
    });

    it("lanza 429 con retryAfter al superar el límite", async () => {
      const opts = { maxRequests: 1, windowMs: 60000, keyPrefix: "apply-429" };

      await applyRateLimit(createMockEvent(), opts);

      const error = await applyRateLimit(createMockEvent(), opts).catch((e) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error.statusCode).toBe(429);
      expect(error.data.retryAfter).toBeGreaterThan(0);
    });
  });
});
