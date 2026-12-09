import { db } from "../db";
import { locationHistory, drivers } from "../db/schema";
import { and, eq, inArray, lt, count as drizzleCount } from "drizzle-orm";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";

const ARCHIVE_DIR = join(process.cwd(), "archives", "gps-history");
const DAYS_TO_KEEP = 90;

function getRetentionCutoff(): Date {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - DAYS_TO_KEEP);
  return cutoff;
}

/** Subquery con los conductores de la organización (aislamiento por tenant). */
function orgDrivers(organizationId: string) {
  return db
    .select({ id: drivers.id })
    .from(drivers)
    .where(eq(drivers.organizationId, organizationId));
}

function scopedWhere(organizationId: string, cutoff: Date) {
  return and(
    lt(locationHistory.recordedAt, cutoff),
    inArray(locationHistory.driverId, orgDrivers(organizationId))
  );
}

/** Retención de GPS **de una sola organización** (nunca de otras empresas). */
export async function countOldRecords(organizationId: string | null): Promise<number> {
  // Bypass de desarrollo sin organización: no hay nada que archivar.
  if (!organizationId) return 0;

  const cutoff = getRetentionCutoff();
  const [result] = await db
    .select({ total: drizzleCount() })
    .from(locationHistory)
    .where(scopedWhere(organizationId, cutoff));
  return result?.total ?? 0;
}

export async function archiveOldHistory(organizationId: string | null): Promise<{
  archived: number;
  remaining: number;
  archiveFile: string;
}> {
  if (!organizationId) return { archived: 0, remaining: 0, archiveFile: "" };

  const cutoff = getRetentionCutoff();
  const BATCH_SIZE = 1000;
  let totalArchived = 0;
  const allRecords: any[] = [];

  console.log(`[GPS Archive] Archiving records older than ${cutoff.toISOString()} (org=${organizationId})`);

  while (true) {
    const batch = await db
      .select({
        id: locationHistory.id,
        driverId: locationHistory.driverId,
        lat: locationHistory.lat,
        lng: locationHistory.lng,
        accuracy: locationHistory.accuracy,
        speed: locationHistory.speed,
        heading: locationHistory.heading,
        recordedAt: locationHistory.recordedAt,
      })
      .from(locationHistory)
      .where(scopedWhere(organizationId, cutoff))
      .limit(BATCH_SIZE);

    if (batch.length === 0) break;

    allRecords.push(...batch);
    totalArchived += batch.length;

    for (const record of batch) {
      await db.delete(locationHistory).where(eq(locationHistory.id, record.id));
    }

    if (batch.length < BATCH_SIZE) break;
  }

  await mkdir(ARCHIVE_DIR, { recursive: true });

  const now = new Date();
  const filename = `gps-history-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.json`;
  const filepath = join(ARCHIVE_DIR, filename);

  const archiveData = {
    archivedAt: now.toISOString(),
    retentionCutoff: cutoff.toISOString(),
    organizationId,
    recordCount: allRecords.length,
    records: allRecords,
  };

  await writeFile(filepath, JSON.stringify(archiveData, null, 2));

  const [remainingResult] = await db
    .select({ total: drizzleCount() })
    .from(locationHistory)
    .where(inArray(locationHistory.driverId, orgDrivers(organizationId)));
  const remaining = remainingResult?.total ?? 0;

  console.log(`[GPS Archive] Archived ${totalArchived} records to ${filename}. Remaining: ${remaining}`);

  return { archived: totalArchived, remaining, archiveFile: filename };
}
