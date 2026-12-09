import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { and, isNull } from "drizzle-orm";
import { organizations } from "../server/db/schema";
import { requireOrg, orgFilter } from "../server/lib/orgScope";
import type { SessionContext } from "../server/utils/guards";

// `createError` es un auto-import de Nitro; en Vitest se stubbea (igual que en
// guards.test.ts).
vi.stubGlobal("createError", (opts: any) => {
  const error = new Error(opts.statusMessage);
  (error as any).statusCode = opts.statusCode;
  throw error;
});

const baseSession: SessionContext = {
  userId: "user-1",
  name: "Test",
  email: "test@test.com",
  role: "dispatcher",
  organizationId: "org-a",
  sessionToken: "tok_123",
  isDevBypass: false,
};

const ORIGINAL_ENV = process.env.NODE_ENV;

describe("requireOrg", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "production";
  });

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_ENV;
  });

  it("devuelve la organización de una sesión normal", () => {
    expect(requireOrg(baseSession)).toBe("org-a");
  });

  it("rechaza con 403 una sesión real sin organización", () => {
    const session = { ...baseSession, organizationId: null };

    try {
      requireOrg(session);
      expect.unreachable("debería haber lanzado 403");
    } catch (err: any) {
      expect(err.statusCode).toBe(403);
      expect(err.message).toMatch(/no organization assigned/);
    }
  });

  it("permite (devolviendo null) solo el bypass de desarrollo", () => {
    const bypass: SessionContext = {
      ...baseSession,
      userId: "dev_bypass_user",
      organizationId: null,
      isDevBypass: true,
    };

    expect(requireOrg(bypass)).toBeNull();
  });
});

describe("orgFilter", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "production";
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_ENV;
    vi.restoreAllMocks();
  });

  it("genera una condición cuando hay organización", () => {
    const condition = orgFilter("org-a", organizations.id);

    expect(condition).toBeDefined();
    expect(typeof condition).toBe("object");
  });

  it("falla cerrado (403) en producción cuando no hay organización", () => {
    // Este es el bug original: devolvía `undefined` y la query corría SIN el
    // WHERE de tenant, leyendo datos de todas las empresas.
    try {
      orgFilter(null, organizations.id);
      expect.unreachable("debería haber lanzado 403");
    } catch (err: any) {
      expect(err.statusCode).toBe(403);
    }
  });

  it("solo permite el sin-filtro en desarrollo (bypass)", () => {
    process.env.NODE_ENV = "development";
    expect(orgFilter(null, organizations.id)).toBeUndefined();
  });

  it("`and()` de Drizzle descarta el undefined (bypass en dev)", () => {
    process.env.NODE_ENV = "development";

    const condition = and(isNull(organizations.deletedAt), orgFilter(null, organizations.id));

    expect(condition).toBeDefined();
  });

  it("en producción `and()` nunca se queda sin condición de organización", () => {
    const condition = and(isNull(organizations.deletedAt), orgFilter("org-a", organizations.id));

    expect(condition).toBeDefined();
    expect(condition).not.toBeNull();
  });

  it("organizaciones distintas generan condiciones distintas", () => {
    const paramValues = (condition: any) =>
      condition.queryChunks
        .filter((chunk: any) => chunk && typeof chunk === "object" && "value" in chunk)
        .map((chunk: any) => chunk.value);

    const a = orgFilter("org-a", organizations.id) as any;
    const b = orgFilter("org-b", organizations.id) as any;

    expect(paramValues(a)).toContain("org-a");
    expect(paramValues(b)).toContain("org-b");
    expect(paramValues(a)).not.toEqual(paramValues(b));
  });
});
