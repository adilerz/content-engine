import { db } from "@/lib/db";
import { ensureGraphSchema } from "@/lib/graph-schema";

const STATEMENTS: string[] = [
  `ALTER TABLE graph_connections ADD COLUMN IF NOT EXISTS published_version_id TEXT`,
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS workflow_media JSONB`,
  `ALTER TABLE article_deliveries ADD COLUMN IF NOT EXISTS bot_id TEXT`,
  `CREATE TABLE IF NOT EXISTS graph_versions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    hash TEXT NOT NULL,
    snapshot JSONB NOT NULL,
    created_by BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_versions_unique_idx ON graph_versions (connection_id, version)`,
  `CREATE INDEX IF NOT EXISTS graph_versions_project_idx ON graph_versions (project_id, connection_id, version DESC)`,
  `CREATE TABLE IF NOT EXISTS graph_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    version_id TEXT,
    article_id TEXT,
    trigger TEXT NOT NULL DEFAULT 'article',
    mode TEXT NOT NULL DEFAULT 'live',
    status TEXT NOT NULL DEFAULT 'queued',
    dedup_key TEXT,
    input JSONB NOT NULL DEFAULT '{}'::jsonb,
    snapshot JSONB,
    options JSONB NOT NULL DEFAULT '{}'::jsonb,
    output JSONB,
    error TEXT,
    resume_at TIMESTAMPTZ,
    lease_until TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_runs_dedup_idx ON graph_runs (project_id, dedup_key) WHERE dedup_key IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS graph_runs_queue_idx ON graph_runs (project_id, status, resume_at)`,
  `CREATE INDEX IF NOT EXISTS graph_runs_connection_idx ON graph_runs (project_id, connection_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS graph_run_steps (
    run_id TEXT NOT NULL REFERENCES graph_runs(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    input JSONB,
    output JSONB,
    branch TEXT,
    error TEXT,
    meta JSONB,
    next_attempt_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    duration_ms INTEGER,
    PRIMARY KEY (run_id, node_id)
  )`,
  `CREATE TABLE IF NOT EXISTS graph_variables (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    connection_id TEXT,
    scope_key TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    value JSONB,
    secret_encrypted TEXT,
    is_secret BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by BIGINT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_variables_unique_idx ON graph_variables (project_id, scope_key, name)`,
  `CREATE TABLE IF NOT EXISTS article_workflow_targets (
    article_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    destination_id TEXT NOT NULL,
    bot_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (article_id, destination_id)
  )`
];

let ready: Promise<void> | null = null;

export function ensureWorkflowSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await ensureGraphSchema();
      const sql = db();
      for (const statement of STATEMENTS) {
        try {
          await sql.query(statement, []);
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (!/already exists|duplicate key/i.test(message)) throw error;
        }
      }
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}