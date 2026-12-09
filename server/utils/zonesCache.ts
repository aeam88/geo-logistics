import { db } from "../db";
import { dispatchZones } from "../db/schema";
import { orgFilter } from "../lib/orgScope";
import { and, isNull } from "drizzle-orm";

interface CacheEntry {
  data: any[];
  expiry: number;
}

const zonesCache = new Map<string, CacheEntry>();
const CACHE_TTL = 60 * 60 * 1000;

function cacheKey(organizationId: string | null): string {
  return `zones:${organizationId ?? "dev-bypass"}`;
}

/**
 * Zonas de la organización, cacheadas 1h por tenant.
 * `organizationId` debe venir de `requireOrg()` (en producción `null` lanza 403).
 */
export async function getCachedZones(organizationId: string | null) {
  const now = Date.now();
  const key = cacheKey(organizationId);
  const cached = zonesCache.get(key);

  if (cached && now < cached.expiry) {
    return cached.data;
  }

  const zones = await db
    .select()
    .from(dispatchZones)
    .where(and(isNull(dispatchZones.deletedAt), orgFilter(organizationId, dispatchZones.organizationId)));

  zonesCache.set(key, {
    data: zones,
    expiry: now + CACHE_TTL,
  });

  return zones;
}

/** Borra toda la caché (las escrituras son poco frecuentes). */
export function invalidateZonesCache() {
  zonesCache.clear();
}
