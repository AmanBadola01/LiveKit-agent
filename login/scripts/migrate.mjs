// Minimal migration runner: applies pending files in migrations/ in order (no extra deps).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// loadEnv parses KEY=VALUE lines from .env.local then .env into process.env.
function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const [key, ...rest] = trimmed.split("=");
      const value = rest.join("=").trim().replace(/^["']|["']$/g, "");
      if (!(key.trim() in process.env)) process.env[key.trim()] = value;
    }
  }
}

// migrate connects, creates the tracking table, and applies each pending file once.
async function migrate() {
  loadEnv();
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    );
    const { rows } = await client.query(`SELECT filename FROM schema_migrations`);
    const applied = new Set(rows.map((r) => r.filename));
    const files = readdirSync(join(root, "migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      console.log(`Applying ${file}...`);
      const sql = readFileSync(join(root, "migrations", file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(`INSERT INTO schema_migrations (filename) VALUES ($1)`, [file]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
      console.log(`Applied ${file}.`);
    }
    console.log("Migrations up to date.");
  } finally {
    await client.end();
  }
}

// main runs the migration and exits nonzero on failure so deploys stop.
async function main() {
  try {
    await migrate();
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
}

void main();
