/**
 * Pipeline de migraciones (F7).
 *
 * Aplica las migraciones de `server/db/migrations` a la base indicada por DATABASE_URL.
 *
 * Mejoras sobre la versión anterior:
 *  - Lee `meta/_journal.json` (drizzle-kit) en orden → ya no hay lista hardcodeada
 *    que haya que recordar actualizar con cada migración nueva.
 *  - Idempotente: registra cada migración aplicada en `__drizzle_migrations`
 *    (mismo esquema/hash sha256 que usa drizzle-kit), así es compatible con
 *    `npm run db:migrate` y se puede correr en cada deploy sin miedo.
 *  - Falla con exit code != 0 si una migración no se puede aplicar (CI bloqueante).
 *  - Solo necesita DATABASE_URL (+ token), no el resto de variables de entorno.
 *
 * Uso:
 *   npm run db:migrate:apply                  # aplica pendientes
 *   npm run db:migrate:apply -- --dry-run     # solo muestra qué falta por aplicar
 */
import { createClient, type Client } from "@libsql/client";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";

config();

const MIGRATIONS_DIR = join(process.cwd(), "server/db/migrations");
const DRY_RUN = process.argv.includes("--dry-run");

interface JournalEntry {
  idx: number;
  tag: string;
  when: number;
}

function loadJournal(): JournalEntry[] {
  const raw = readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf-8");
  const journal = JSON.parse(raw) as { entries: JournalEntry[] };
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

function readMigration(tag: string): { sql: string; hash: string; statements: string[] } {
  const sql = readFileSync(join(MIGRATIONS_DIR, `${tag}.sql`), "utf-8");
  const hash = createHash("sha256").update(sql).digest("hex");
  const statements = sql
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return { sql, hash, statements };
}

async function ensureMigrationsTable(client: Client) {
  await client.execute(
    `CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hash text NOT NULL,
      created_at numeric
    )`
  );
}

async function getAppliedHashes(client: Client): Promise<Set<string>> {
  const res = await client.execute("SELECT hash FROM __drizzle_migrations");
  return new Set(res.rows.map((row) => String(row.hash)));
}

/**
 * Base de datos que ya tiene tablas pero ningún registro de migraciones
 * (p. ej. creada a mano o migrada con una versión anterior del script).
 * En vez de chocar con "table already exists", la marcamos como ya aplicada.
 */
async function needsBaseline(client: Client, applied: Set<string>): Promise<boolean> {
  if (applied.size > 0) return false;
  const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
  // Excluimos las tablas internas: `__drizzle_migrations` y las de SQLite
  // (`sqlite_sequence` se crea sola al usar AUTOINCREMENT).
  const userTables = tables.rows
    .map((row) => String(row.name))
    .filter((name) => !name.startsWith("sqlite_") && !name.startsWith("__drizzle"));
  return userTables.length > 0;
}

async function recordMigration(client: Client, hash: string, when: number) {
  await client.execute({
    sql: "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
    args: [hash, when],
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[migrate] DATABASE_URL no está definida");
    process.exit(1);
  }

  const client = createClient({
    url,
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  });

  const journal = loadJournal();
  console.log(`[migrate] Base destino: ${url.replace(/:[^:@/]*@/, ":***@")}`);
  console.log(`[migrate] ${journal.length} migraciones en el journal`);

  await ensureMigrationsTable(client);
  const applied = await getAppliedHashes(client);

  const pending: Array<{ entry: JournalEntry; hash: string; statements: string[] }> = [];
  for (const entry of journal) {
    const { hash, statements } = readMigration(entry.tag);
    if (!applied.has(hash)) pending.push({ entry, hash, statements });
  }

  if (pending.length === 0) {
    console.log("[migrate] ✔ Base de datos actualizada, no hay migraciones pendientes");
    return;
  }

  if (DRY_RUN) {
    console.log(`[migrate] Pendientes (${pending.length}):`);
    for (const p of pending) console.log(`  - ${p.entry.tag}.sql (${p.statements.length} statements)`);
    process.exit(2); // código distinto de 0 para que el drift check del CI pueda detectarlo
  }

  if (await needsBaseline(client, applied)) {
    console.log("[migrate] ⚠ Base con tablas existentes y sin tracking: se marca como baseline");
    for (const entry of journal) await recordMigration(client, readMigration(entry.tag).hash, entry.when);
    console.log("[migrate] ✔ Baseline registrado, nada que aplicar");
    return;
  }

  for (const { entry, hash, statements } of pending) {
    console.log(`[migrate] Aplicando ${entry.tag}.sql (${statements.length} statements)...`);
    for (const [i, statement] of statements.entries()) {
      try {
        await client.execute(statement);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[migrate] ✖ Error en ${entry.tag}.sql, statement #${i + 1}:`);
        console.error(`  ${message}`);
        console.error(`  SQL: ${statement.slice(0, 300)}`);
        process.exit(1);
      }
    }
    await recordMigration(client, hash, entry.when);
    console.log(`[migrate] ✔ ${entry.tag}.sql aplicada`);
  }

  console.log(`[migrate] ✔ ${pending.length} migración(es) aplicadas correctamente`);
}

main().catch((err) => {
  console.error("[migrate] ✖ Fallo inesperado:", err?.message || err);
  process.exit(1);
});
