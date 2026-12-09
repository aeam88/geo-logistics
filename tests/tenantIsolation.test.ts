import { describe, it, expect, vi, beforeAll } from "vitest";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import * as schema from "../server/db/schema";
import {
  organizations,
  routes,
  deliveryStops,
  drivers,
  user,
  orders,
  clients,
} from "../server/db/schema";
import { orgFilter } from "../server/lib/orgScope";

/**
 * Aislamiento cross-tenant (F9 punto 1).
 *
 * Corre contra un SQLite **en memoria** con las migraciones reales del
 * proyecto, para demostrar con SQL de verdad que:
 *   1. sin el filtro, una organización ve los datos de la otra (el bug), y
 *   2. con `orgFilter()` cada organización solo ve lo suyo.
 */

vi.stubGlobal("createError", (opts: any) => {
  const error = new Error(opts.statusMessage);
  (error as any).statusCode = opts.statusCode;
  throw error;
});

const client = createClient({ url: ":memory:" });
const db = drizzle(client, { schema });

async function applyMigrations() {
  const dir = join(process.cwd(), "server/db/migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) await client.execute(trimmed);
    }
  }
}

beforeAll(async () => {
  await applyMigrations();

  await db.insert(organizations).values([
    { id: "org-a", name: "Empresa A", slug: "empresa-a" },
    { id: "org-b", name: "Empresa B", slug: "empresa-b" },
  ]);

  await db.insert(user).values([
    {
      id: "user-a",
      name: "Admin A",
      email: "admin@a.cl",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      role: "admin",
      organizationId: "org-a",
    },
    {
      id: "user-b",
      name: "Admin B",
      email: "admin@b.cl",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      role: "admin",
      organizationId: "org-b",
    },
  ]);

  await db.insert(drivers).values([
    { id: "drv-a", organizationId: "org-a", userId: "user-a", vehiclePlate: "AA-11" },
    { id: "drv-b", organizationId: "org-b", userId: "user-b", vehiclePlate: "BB-22" },
  ]);

  await db.insert(routes).values([
    { id: "route-a", organizationId: "org-a", driverId: "drv-a", date: "2026-12-09" },
    { id: "route-b", organizationId: "org-b", driverId: "drv-b", date: "2026-12-09" },
  ]);

  await db.insert(deliveryStops).values([
    {
      id: "stop-a",
      routeId: "route-a",
      clientName: "Cliente A",
      address: "Av. Siempreviva 742",
      lat: -33.45,
      lng: -70.64,
      stopOrder: 1,
    },
    {
      id: "stop-b",
      routeId: "route-b",
      clientName: "Cliente B",
      address: "Calle Falsa 123",
      lat: -33.46,
      lng: -70.65,
      stopOrder: 1,
    },
  ]);

  await db.insert(clients).values([
    { id: "client-a", organizationId: "org-a", name: "Cliente A" },
    { id: "client-b", organizationId: "org-b", name: "Cliente B" },
  ]);

  await db.insert(orders).values([
    { id: "order-a", organizationId: "org-a", clientId: "client-a", deliveryAddress: "Av. Siempreviva 742" },
    { id: "order-b", organizationId: "org-b", clientId: "client-b", deliveryAddress: "Calle Falsa 123" },
  ]);
});

describe("Aislamiento cross-tenant (SQL real)", () => {
  it("SIN filtro de tenant se devuelven los datos de las dos organizaciones (el bug original)", async () => {
    const allRoutes = await db.select({ id: routes.id }).from(routes);

    expect(allRoutes.map((r) => r.id).sort()).toEqual(["route-a", "route-b"]);
  });

  it("rutas: cada organización solo ve las suyas", async () => {
    const routesA = await db
      .select({ id: routes.id })
      .from(routes)
      .where(and(isNull(routes.deletedAt), orgFilter("org-a", routes.organizationId)));

    expect(routesA.map((r) => r.id)).toEqual(["route-a"]);
  });

  it("conductores: cada organización solo ve los suyos", async () => {
    const driversB = await db
      .select({ id: drivers.id })
      .from(drivers)
      .where(orgFilter("org-b", drivers.organizationId));

    expect(driversB.map((d) => d.id)).toEqual(["drv-b"]);
  });

  it("clientes y órdenes: aislados por organización", async () => {
    const clientsA = await db
      .select({ id: clients.id })
      .from(clients)
      .where(orgFilter("org-a", clients.organizationId));

    const ordersB = await db
      .select({ id: orders.id })
      .from(orders)
      .where(orgFilter("org-b", orders.organizationId));

    expect(clientsA.map((c) => c.id)).toEqual(["client-a"]);
    expect(ordersB.map((o) => o.id)).toEqual(["order-b"]);
  });

  it("paradas (sin columna de org): el filtro pasa por la ruta dueña", async () => {
    const stopsA = await db
      .select({ id: deliveryStops.id })
      .from(deliveryStops)
      .innerJoin(routes, eq(deliveryStops.routeId, routes.id))
      .where(and(isNull(deliveryStops.deletedAt), orgFilter("org-a", routes.organizationId)));

    expect(stopsA.map((s) => s.id)).toEqual(["stop-a"]);
  });

  it("usuarios: el listado de admin no cruza organizaciones", async () => {
    const usersA = await db
      .select({ id: user.id })
      .from(user)
      .where(orgFilter("org-a", user.organizationId));

    expect(usersA.map((u) => u.id)).toEqual(["user-a"]);
  });

  it("sin organización en producción el filtro falla cerrado (403)", () => {
    const ORIGINAL_ENV = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    try {
      orgFilter(null, routes.organizationId);
      expect.unreachable("debería haber lanzado 403");
    } catch (err: any) {
      expect(err.statusCode).toBe(403);
    } finally {
      process.env.NODE_ENV = ORIGINAL_ENV;
    }
  });
});
