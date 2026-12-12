import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { readSwitch } from "@/lib/publisher";
import { requireAiForPublish } from "@/lib/prompt-rules";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";

type Row = Record<string, unknown>;

export type IssueLevel = "error" | "warn" | "info";
export type PipelineIssue = { level: IssueLevel; message: string; href: string };
export type NodeStat = { ok: number; failed: number; skipped: number; running: number; avgMs: number };
export type PipelineWorkflow = {
  id: string;
  name: string;
  enabled: boolean;
  published: boolean;
  version: number | null;
  sourceIds: string[];
};
export type PipelineSource = {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  status: string;
  error: string | null;
  lastFetchedAt: string | null;
  nextFetchAt: string | null;
  lastItems: number;
  lastInserted: number;
  received24h: number;
  processing: number;
  review: number;
  scheduled: number;
  published24h: number;
  failed: number;
  filtered24h: number;
  route: "workflow" | "auto" | "review";
  workflow: { id: string; name: string; version: number | null } | null;
  destinationIds: string[];
};
export type PipelineProfile = {
  id: string;
  name: string;
  model: string;
  provider: string;
  priority: number;
  usable: boolean;
  state: "ok" | "disabled" | "limited" | "error";
  error: string | null;
  requestsToday: number;
};
export type PipelineDestination = {
  id: string;
  name: string;
  chatId: string;
  enabled: boolean;
  isDefault: boolean;
  status: string;
  error: string | null;
  lastPublishedAt: string | null;
  queued: number;
  sent24h: number;
};
export type PipelineRecent = {
  id: string;
  title: string;
  status: string;
  source: string;
  updatedAt: string | null;
  error: string | null;
};
export type PipelineSnapshot = {
  ok: true;
  generatedAt: string;
  project: { id: string; name: string; status: string; lastTickAt: string | null; lastMaintenanceAt: string | null };
  totals: { received24h: number; processing: number; attention: number; review: number; scheduled: number; published24h: number; filtered24h: number };
  runs24h: Record<string, number>;
  switches: { autoPublish: boolean; killSwitch: boolean; requireAi: boolean; aiReady: boolean };
  reviewChat: string;
  sources: PipelineSource[];
  profiles: PipelineProfile[];
  destinations: PipelineDestination[];
  workflows: PipelineWorkflow[];
  nodeStats: Record<string, NodeStat>;
  recent: PipelineRecent[];
  issues: PipelineIssue[];
};

const n = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const s = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
const t = (value: unknown): string | null => {
  if (!value) return null;
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
function list(value: unknown): string[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return []; }
  }
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

async function safeRows(query: PromiseLike<unknown>): Promise<Row[]> {
  try {
    return (await query) as Row[];
  } catch (error) {
    console.error("Pipeline partial query failed:", error instanceof Error ? error.message : error);
    return [];
  }
}

export async function loadPipeline(projectId: string): Promise<PipelineSnapshot | null> {
  await ensureWorkflowSchema();
  const sql = db();

  const [
    projectRows, sourceRows, totalRows, profileRows, destinationRows, ruleRows,
    settingRows, workflowRows, stepRows, runRows, recentRows,
    autoPublish, killSwitch, requireAi
  ] = await Promise.all([
    safeRows(sql`
      SELECT id, name, status, last_tick_at, last_maintenance_at
      FROM workspace_projects WHERE id = ${projectId} LIMIT 1
    `),
    safeRows(sql`
      SELECT s.id, s.name, s.enabled, s.poll_interval_minutes, s.last_status, s.last_error,
             s.last_fetched_at, s.next_fetch_at, s.last_item_count, s.last_inserted_count,
             COUNT(a.id) FILTER (WHERE a.created_at > NOW() - INTERVAL '24 hours')::int AS received_24h,
             COUNT(a.id) FILTER (WHERE a.status IN ('discovered', 'processing'))::int AS processing,
             COUNT(a.id) FILTER (WHERE a.status = 'pending_review')::int AS review,
             COUNT(a.id) FILTER (WHERE a.status IN ('scheduled', 'publishing'))::int AS scheduled,
             COUNT(a.id) FILTER (WHERE a.status = 'published'
               AND COALESCE(a.published_at_actual, a.updated_at) > NOW() - INTERVAL '24 hours')::int AS published_24h,
             COUNT(a.id) FILTER (WHERE a.status IN ('processing_failed', 'review_sending'))::int AS failed,
             COUNT(a.id) FILTER (WHERE a.status = 'filtered' AND a.updated_at > NOW() - INTERVAL '24 hours')::int AS filtered_24h
      FROM news_sources s
      LEFT JOIN articles a ON a.origin_source_id = s.id AND a.project_id = s.project_id
      WHERE s.project_id = ${projectId} AND s.archived_at IS NULL
      GROUP BY s.id
      ORDER BY s.enabled DESC, s.created_at ASC
    `),
    safeRows(sql`
      SELECT
        COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS received_24h,
        COUNT(*) FILTER (WHERE status IN ('discovered', 'processing'))::int AS processing,
        COUNT(*) FILTER (WHERE status IN ('processing_failed', 'review_sending'))::int AS attention,
        COUNT(*) FILTER (WHERE status = 'pending_review')::int AS review,
        COUNT(*) FILTER (WHERE status IN ('scheduled', 'publishing'))::int AS scheduled,
        COUNT(*) FILTER (WHERE status = 'published'
          AND COALESCE(published_at_actual, updated_at) > NOW() - INTERVAL '24 hours')::int AS published_24h,
        COUNT(*) FILTER (WHERE status = 'filtered' AND updated_at > NOW() - INTERVAL '24 hours')::int AS filtered_24h
      FROM articles WHERE project_id = ${projectId}
    `),
    safeRows(sql`
      SELECT p.id, p.name, p.model_id, p.priority, p.enabled AS profile_enabled,
             c.provider, c.enabled AS connection_enabled, c.last_status, c.last_error,
             c.exhausted_until, c.requests_today, c.usage_date
      FROM ai_profiles p
      INNER JOIN ai_connections c ON c.id = p.connection_id AND c.project_id = p.project_id
      WHERE p.project_id = ${projectId} AND p.task = 'news_draft'
      ORDER BY p.priority ASC, p.created_at ASC
    `),
    safeRows(sql`
      SELECT d.id, d.name, d.chat_id, d.enabled, d.is_default, d.last_status, d.last_error, d.last_published_at,
             (SELECT COUNT(*)::int FROM article_deliveries x
               WHERE x.project_id = d.project_id AND x.destination_id = d.id
                 AND x.status IN ('queued', 'sending', 'failed')) AS queued,
             (SELECT COUNT(*)::int FROM article_deliveries x
               WHERE x.project_id = d.project_id AND x.destination_id = d.id
                 AND x.status = 'sent' AND x.sent_at > NOW() - INTERVAL '24 hours') AS sent_24h
      FROM destinations d WHERE d.project_id = ${projectId} ORDER BY d.created_at ASC
    `),
    safeRows(sql`
      SELECT r.id, r.name, r.mode, r.enabled, r.all_sources,
             COALESCE((SELECT json_agg(rs.source_id) FROM rule_sources rs
                       WHERE rs.rule_id = r.id AND rs.project_id = ${projectId}), '[]'::json) AS source_ids,
             COALESCE((SELECT json_agg(rd.destination_id) FROM rule_destinations rd
                       WHERE rd.rule_id = r.id AND rd.project_id = ${projectId}), '[]'::json) AS destination_ids
      FROM publish_rules r WHERE r.project_id = ${projectId}
    `),
    safeRows(sql`
      SELECT value FROM project_settings
      WHERE project_id = ${projectId} AND setting_key = 'review_chat_id' LIMIT 1
    `),
    safeRows(sql`
      SELECT c.id, c.name, c.enabled, c.published_version_id, v.version,
             COALESCE((
               SELECT jsonb_agg(n->>'refId')
               FROM jsonb_array_elements(v.snapshot->'nodes') AS n
               WHERE n->>'kind' = 'source' AND n->>'connectionId' = c.id AND n->>'refId' IS NOT NULL
             ), '[]'::jsonb) AS source_ids
      FROM graph_connections c
      LEFT JOIN graph_versions v ON v.id = c.published_version_id
      WHERE c.project_id = ${projectId}
      ORDER BY c.created_at ASC
    `),
    safeRows(sql`
      SELECT st.node_id, st.status, COUNT(*)::int AS total, COALESCE(AVG(st.duration_ms), 0)::int AS avg_ms
      FROM graph_run_steps st
      INNER JOIN graph_runs r ON r.id = st.run_id
      WHERE st.project_id = ${projectId} AND r.mode = 'live' AND r.created_at > NOW() - INTERVAL '24 hours'
      GROUP BY st.node_id, st.status
    `),
    safeRows(sql`
      SELECT status, COUNT(*)::int AS total FROM graph_runs
      WHERE project_id = ${projectId} AND mode = 'live' AND created_at > NOW() - INTERVAL '24 hours'
      GROUP BY status
    `),
    safeRows(sql`
      SELECT id, COALESCE(draft_title, source_title) AS title, status, origin_source_name, updated_at, error_message
      FROM articles
      WHERE project_id = ${projectId} AND status <> 'superseded'
      ORDER BY updated_at DESC LIMIT 14
    `),
    readSwitch("auto_publish_enabled", false, projectId).catch(() => false),
    readSwitch("global_kill_switch", true, projectId).catch(() => true),
    requireAiForPublish(projectId).catch(() => true)
  ]);

  const projectRow = projectRows[0];
  if (!projectRow) return null;
  const project = {
    id: s(projectRow.id),
    name: s(projectRow.name),
    status: s(projectRow.status),
    lastTickAt: t(projectRow.last_tick_at),
    lastMaintenanceAt: t(projectRow.last_maintenance_at)
  };

  const totalsRow = totalRows[0] || {};
  const totals = {
    received24h: n(totalsRow.received_24h),
    processing: n(totalsRow.processing),
    attention: n(totalsRow.attention),
    review: n(totalsRow.review),
    scheduled: n(totalsRow.scheduled),
    published24h: n(totalsRow.published_24h),
    filtered24h: n(totalsRow.filtered_24h)
  };

  // ───── AI profiles ─────
  const profiles: PipelineProfile[] = profileRows.map((row) => {
    const exhausted = row.exhausted_until ? new Date(s(row.exhausted_until)).getTime() > Date.now() : false;
    const lastStatus = s(row.last_status);
    const state: PipelineProfile["state"] = !row.profile_enabled || !row.connection_enabled
      ? "disabled"
      : lastStatus === "auth_error"
        ? "error"
        : exhausted
          ? "limited"
          : "ok";
    return {
      id: s(row.id),
      name: s(row.name),
      model: s(row.model_id),
      provider: s(row.provider),
      priority: n(row.priority),
      usable: state === "ok",
      state,
      error: row.last_error ? s(row.last_error) : null,
      requestsToday: n(row.requests_today)
    };
  });
  const legacyAi = projectId === "content-engine" && Boolean(config.geminiApiKey);
  const aiReady = profiles.some((item) => item.usable) || (profiles.length === 0 && legacyAi);

  // ───── Destinations ─────
  const destinations: PipelineDestination[] = destinationRows.map((row) => ({
    id: s(row.id),
    name: s(row.name),
    chatId: s(row.chat_id),
    enabled: Boolean(row.enabled),
    isDefault: Boolean(row.is_default),
    status: s(row.last_status),
    error: row.last_error ? s(row.last_error) : null,
    lastPublishedAt: t(row.last_published_at),
    queued: n(row.queued),
    sent24h: n(row.sent_24h)
  }));
  const enabledDestinations = new Set(destinations.filter((item) => item.enabled).map((item) => item.id));
  const defaultDestinations = destinations.filter((item) => item.enabled && item.isDefault).map((item) => item.id);

  // ───── Publish rules (mirrors resolveRouting) ─────
  const rules = ruleRows
    .map((row) => ({
      mode: s(row.mode),
      enabled: Boolean(row.enabled),
      allSources: Boolean(row.all_sources),
      sourceIds: list(row.source_ids),
      destinationIds: list(row.destination_ids)
    }))
    .filter((rule) => rule.enabled && rule.mode !== "paused");

  // ───── Published workflows → which sources they cover ─────
  const workflows: PipelineWorkflow[] = workflowRows.map((row) => ({
    id: s(row.id),
    name: s(row.name),
    enabled: Boolean(row.enabled),
    published: Boolean(row.published_version_id),
    version: row.version === null || row.version === undefined ? null : n(row.version),
    sourceIds: list(row.source_ids)
  }));
  const coverage = new Map<string, PipelineWorkflow>();
  for (const workflow of workflows) {
    if (!workflow.published || !workflow.enabled) continue;
    for (const sourceId of workflow.sourceIds) if (!coverage.has(sourceId)) coverage.set(sourceId, workflow);
  }

  // ───── Sources with their effective route ─────
  const sources: PipelineSource[] = sourceRows.map((row) => {
    const id = s(row.id);
    const covering = coverage.get(id) ?? null;
    const matching = rules.filter((rule) => rule.allSources || rule.sourceIds.includes(id));
    let destinationIds = [...new Set(matching.flatMap((rule) => rule.destinationIds))].filter((item) => enabledDestinations.has(item));
    const auto = !covering && matching.length > 0 && matching.every((rule) => rule.mode === "auto")
      && autoPublish && !killSwitch && destinationIds.length > 0;
    if (destinationIds.length === 0) destinationIds = defaultDestinations;
    return {
      id,
      name: s(row.name),
      enabled: Boolean(row.enabled),
      intervalMinutes: n(row.poll_interval_minutes),
      status: s(row.last_status),
      error: row.last_error ? s(row.last_error) : null,
      lastFetchedAt: t(row.last_fetched_at),
      nextFetchAt: t(row.next_fetch_at),
      lastItems: n(row.last_item_count),
      lastInserted: n(row.last_inserted_count),
      received24h: n(row.received_24h),
      processing: n(row.processing),
      review: n(row.review),
      scheduled: n(row.scheduled),
      published24h: n(row.published_24h),
      failed: n(row.failed),
      filtered24h: n(row.filtered_24h),
      route: covering ? "workflow" : auto ? "auto" : "review",
      workflow: covering ? { id: covering.id, name: covering.name, version: covering.version } : null,
      destinationIds: covering ? [] : destinationIds
    };
  });

  // ───── Per-node live stats ─────
  const nodeStats: Record<string, NodeStat> = {};
  for (const row of stepRows) {
    const id = s(row.node_id);
    const stat = nodeStats[id] || (nodeStats[id] = { ok: 0, failed: 0, skipped: 0, running: 0, avgMs: 0 });
    const status = s(row.status);
    const total = n(row.total);
    if (status === "success") { stat.ok += total; stat.avgMs = n(row.avg_ms); }
    else if (status === "failed") stat.failed += total;
    else if (status === "skipped") stat.skipped += total;
    else if (status === "running" || status === "waiting") stat.running += total;
  }
  const runs24h: Record<string, number> = {};
  for (const row of runRows) runs24h[s(row.status)] = n(row.total);

  // ───── Review chat ─────
  const configured = typeof settingRows[0]?.value === "string" ? String(settingRows[0].value).trim() : "";
  let legacyReview = "";
  if (projectId === "content-engine") {
    try { legacyReview = config.telegramAdminChatId; } catch { legacyReview = ""; }
  }
  const reviewChat = configured || legacyReview;

  // ───── Issues ─────
  const base = `/projects/${projectId}`;
  const issues: PipelineIssue[] = [];
  const push = (level: IssueLevel, message: string, href: string) => issues.push({ level, message, href });

  if (project.status !== "active") {
    push("error", project.status === "paused"
      ? "پروژه متوقف است؛ دریافت و پردازش خودکار خبر انجام نمی‌شود."
      : "پروژه هنوز فعال نشده است؛ زمان‌بند فقط پروژه‌های فعال را اجرا می‌کند.", `${base}/settings`);
  } else {
    const tick = project.lastTickAt ? Date.parse(project.lastTickAt) : 0;
    if (!tick || Date.now() - tick > 20 * 60_000) {
      push("warn", "زمان‌بند چند دقیقه است اجرا نشده؛ Cron یا GitHub Workflow را بررسی کن.", `${base}/scheduler`);
    }
  }
  if (sources.length === 0) push("warn", "هیچ منبع خبری ثبت نشده است.", `${base}/sources`);
  else if (!sources.some((item) => item.enabled)) push("warn", "همهٔ منابع غیرفعال‌اند.", `${base}/sources`);

  if (!aiReady) {
    push(requireAi ? "error" : "warn", requireAi
      ? "هیچ پروفایل AI قابل‌استفاده‌ای نیست؛ پردازش خبرها متوقف می‌شود و خبرها در «خطای پردازش» می‌مانند."
      : "هیچ پروفایل AI قابل‌استفاده‌ای نیست؛ متن خام منبع ارسال می‌شود.", `${base}/models`);
  } else {
    for (const profile of profiles.filter((item) => item.state === "error").slice(0, 2)) {
      push("warn", `کلید API پروفایل «${profile.name}» نامعتبر است.`, `${base}/models`);
    }
  }
  if (sources.some((item) => item.enabled && item.route !== "auto") && !reviewChat) {
    push("error", "چت بازبینی تنظیم نشده؛ پیش‌نویس‌ها به جایی ارسال نمی‌شوند.", `${base}/settings`);
  }
  if (!destinations.some((item) => item.enabled)) {
    push("warn", "هیچ مقصد فعالی تعریف نشده است؛ خبر تأییدشده جایی منتشر نمی‌شود.", `${base}/control`);
  }
  for (const source of sources.filter((item) => item.enabled && item.status === "failed").slice(0, 3)) {
    push("warn", `دریافت منبع «${source.name}» ناموفق است${source.error ? `: ${source.error.slice(0, 120)}` : "."}`, `${base}/sources`);
  }
  if (totals.attention > 0) {
    push("warn", `${totals.attention.toLocaleString("fa-IR")} خبر در وضعیت خطا یا تلاش مجدد است.`, `${base}/queue`);
  }
  for (const workflow of workflows.filter((item) => item.published && !item.enabled).slice(0, 3)) {
    push("warn", `Connection «${workflow.name}» منتشر شده ولی غیرفعال است و اجرا نمی‌شود.`, base);
  }
  for (const workflow of workflows.filter((item) => !item.published).slice(0, 3)) {
    push("info", `Connection «${workflow.name}» هنوز منتشر نشده و روی هیچ خبری اجرا نمی‌شود.`, base);
  }
  if (sources.length > 0 && workflows.length === 0) {
    push("info", "همهٔ منابع از مسیر پیش‌فرض (AI، بازبینی) عبور می‌کنند. برای جریان سفارشی، روی «ساخت Connection» بزن.", base);
  }
  const order: Record<IssueLevel, number> = { error: 0, warn: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    project,
    totals,
    runs24h,
    switches: { autoPublish, killSwitch, requireAi, aiReady },
    reviewChat,
    sources,
    profiles,
    destinations,
    workflows,
    nodeStats,
    recent: recentRows.map((row) => ({
      id: s(row.id),
      title: s(row.title),
      status: s(row.status),
      source: s(row.origin_source_name),
      updatedAt: t(row.updated_at),
      error: row.error_message ? s(row.error_message) : null
    })),
    issues
  };
}