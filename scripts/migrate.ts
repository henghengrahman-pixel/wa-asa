import { readdir, readFile } from "node:fs/promises";
import { db, transaction } from "../lib/db";

async function migrate() {
  await transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(51001)");
    await client.query("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const files = (await readdir("migrations")).filter(name => name.endsWith(".sql")).sort();
    for (const name of files) {
      const existing = await client.query("SELECT 1 FROM migrations WHERE name=$1", [name]);
      if (existing.rowCount) continue;
      await client.query(await readFile("migrations/" + name, "utf8"));
      await client.query("INSERT INTO migrations(name) VALUES ($1)", [name]);
      console.log("Migrasi", name);
    }
  });
}
migrate().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.end());
