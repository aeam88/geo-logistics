import { db } from "../db";
import { organizations } from "../db/schema";
import { isNull } from "drizzle-orm";
import { archiveOldHistory, countOldRecords } from "../utils/gpsArchive";

/**
 * Tarea programada: archivar historial GPS antiguo diariamente.
 * Se ejecuta a las 3:00 AM cada día.
 *
 * En producción, esto se ejecutaría como un cron job real
 * o una Edge Function programada.
 *
 * La retención corre **organización por organización** (F9): el archivado de
 * una empresa nunca toca los datos de otra.
 */
export default defineTask({
  meta: {
    name: "archive-gps-history",
    description: "Archiva registros GPS de location_history con más de 90 días a un archivo JSON y los elimina de la DB.",
  },
  async run() {
    console.log("[Cron] Running GPS history archive task...");

    try {
      const orgs = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(isNull(organizations.deletedAt));

      let archived = 0;
      let remaining = 0;
      let files: string[] = [];

      for (const org of orgs) {
        const oldCount = await countOldRecords(org.id);
        if (oldCount === 0) continue;

        console.log(`[Cron] org=${org.id}: ${oldCount} old records. Archiving...`);
        const result = await archiveOldHistory(org.id);
        archived += result.archived;
        remaining += result.remaining;
        if (result.archiveFile) files.push(result.archiveFile);
      }

      if (archived === 0) {
        console.log("[Cron] No old records to archive.");
        return { result: "no_records_to_archive", archived: 0 };
      }

      console.log(`[Cron] Archive complete: ${archived} archived, ${remaining} remaining.`);
      return {
        result: "success",
        archived,
        remaining,
        archiveFile: files.join(", "),
      };
    } catch (err) {
      console.error("[Cron] GPS archive task failed:", err);
      return { result: "error", error: String(err) };
    }
  },
});
