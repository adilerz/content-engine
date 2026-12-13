import { createHash } from "node:crypto";
import { db } from "@/lib/db";

const pending = new Map<string, Promise<void>>();
const UPSERT = "INSERT INTO schema_meta (name, hash, applied_at) VALUES ($1, $2, NOW()) ON CONFLICT (name) DO UPDATE SET hash = EXCLUDED.hash, applied_at = NOW()";

async function apply(name: string, hash: string, statements: string[]): Promise<void> {
  const sql = db();
  try {
    const rows = await sql.query("SELECT hash FROM schema_meta WHERE name = $1", [name]) as unknown as Array<{ hash: string }>;
    if (rows[0]?.hash === hash) return;
  } catch {
    await sql.query("CREATE TABLE IF NOT EXISTS schema_meta (name TEXT PRIMARY KEY, hash TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())", []);
  }

  try {
    await sql.transaction((tx) => [
      ...statements.map((statement) => tx.query(statement, [])),
      tx.query(UPSERT, [name, hash])
    ]);
  } catch {
    for (const statement of statements) {
      try {
        await sql.query(statement, []);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!/already exists|duplicate key/i.test(message)) throw error;
      }
    }
    await sql.query(UPSERT, [name, hash]);
  }
}

export function ensureSchema(name: string, statements: string[], before?: () => Promise<void>): Promise<void> {
  const existing = pending.get(name);
  if (existing) return existing;
  const hash = createHash("md5").update(statements.join("\n")).digest("hex");
  const job = (async () => {
    if (before) await before();
    await apply(name, hash, statements);
  })().catch((error) => {
    pending.delete(name);
    throw error;
  });
  pending.set(name, job);
  return job;
}
