import { authorizeProject } from "@/lib/workspaces";
import { hasPermission, type Permission } from "@/lib/access";
import { describeNodes } from "@/lib/workflow/registry";
import { FILTERS, OPERATORS } from "@/lib/workflow/template";
import { executeSpecificRun, startTestRun } from "@/lib/workflow/executor";
import {
  cancelRun,
  connectionStatus,
  deleteVariable,
  duplicateConnection,
  getRunDetail,
  inspectConnection,
  listRuns,
  latestSampleForConnection,
  listVariables,
  listVersions,
  pauseRun,
  publishConnection,
  resumeRun,
  retryRun,
  rollbackConnection,
  saveVariable,
  unpublishConnection
} from "@/lib/workflow/store";
import { WorkflowError } from "@/lib/workflow/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

const ACTION_PERMISSIONS: Record<string, Permission> = {
  validate: "queue.view",
  publish: "rules.manage",
  unpublish: "rules.manage",
  rollback: "rules.manage",
  duplicate: "rules.manage",
  test_run: "rules.manage",
  quick_test: "rules.manage",
  run_cancel: "rules.manage",
  run_pause: "rules.manage",
  run_resume: "rules.manage",
  run_retry: "rules.manage",
  save_variable: "rules.manage",
  delete_variable: "rules.manage"
};

function fail(error: string, status = 400, extra: Record<string, unknown> = {}) {
  return Response.json({ ok: false, error, ...extra }, { status, headers: NO_STORE });
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function handle(error: unknown, label: string) {
  if (error instanceof WorkflowError) return fail(error.message, error.status, error.issues ? { issues: error.issues } : {});
  console.error(label, error instanceof Error ? error.message : error);
  return fail("عملیات Workflow انجام نشد.", 500);
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    const access = await authorizeProject(request, "queue.view", projectId);
    if (!access) return fail("Unauthorized", 401);
    const url = new URL(request.url);
    const view = url.searchParams.get("view") || "status";
    const connectionId = text(url.searchParams.get("connectionId"), 80);

    if (view === "nodes") {
      return Response.json({ ok: true, nodes: describeNodes(), filters: FILTERS, operators: OPERATORS }, { headers: NO_STORE });
    }
    if (view === "run") {
      const detail = await getRunDetail(projectId, text(url.searchParams.get("runId"), 80));
      return Response.json({ ok: true, ...detail }, { headers: NO_STORE });
    }
    if (view === "runs") {
      return Response.json({ ok: true, runs: await listRuns(projectId, connectionId || null, 40) }, { headers: NO_STORE });
    }
    if (view === "variables") {
      return Response.json({ ok: true, variables: await listVariables(projectId, connectionId || null) }, { headers: NO_STORE });
    }
    if (!connectionId) return fail("شناسه Connection الزامی است.");
    if (view === "versions") {
      return Response.json({ ok: true, versions: await listVersions(projectId, connectionId) }, { headers: NO_STORE });
    }
    return Response.json({ ok: true, ...(await connectionStatus(projectId, connectionId)) }, { headers: NO_STORE });
  } catch (error) {
    return handle(error, "Workflow load failed:");
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return fail("درخواست JSON معتبر نیست.");
  }

  const action = text(payload.action, 40);
  const permission = ACTION_PERMISSIONS[action];
  if (!permission) return fail("عملیات ناشناخته است.");

  try {
    const access = await authorizeProject(request, permission, projectId);
    if (!access) return fail("برای این عملیات دسترسی کافی نداری.", 403);
    const connectionId = text(payload.connectionId, 80);
    const runId = text(payload.runId, 80);

    if (action === "validate") {
      const result = await inspectConnection(projectId, connectionId);
      return Response.json({ ok: true, issues: result.issues }, { headers: NO_STORE });
    }

    if (action === "publish") {
      const result = await publishConnection(projectId, connectionId, access.id, text(payload.note, 300));
      return Response.json({ ok: true, versionId: result.versionId, issues: result.issues }, { headers: NO_STORE });
    }

    if (action === "unpublish") {
      await unpublishConnection(projectId, connectionId, access.id);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "rollback") {
      await rollbackConnection(projectId, connectionId, text(payload.versionId, 80), access.id);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "duplicate") {
      const id = await duplicateConnection(projectId, connectionId, access.id);
      return Response.json({ ok: true, connectionId: id }, { headers: NO_STORE });
    }

    if (action === "test_run") {
      const sample = payload.sample && typeof payload.sample === "object" ? payload.sample as Record<string, unknown> : {};
      const id = await startTestRun(projectId, connectionId, access.id, {
        source: payload.source === "published" ? "published" : "draft",
        mock: payload.mock !== false,
        sample: {
          title: text(sample.title, 500),
          excerpt: text(sample.excerpt, 6000),
          link: text(sample.link, 2000),
          imageUrl: text(sample.imageUrl, 2000),
          sourceName: text(sample.sourceName, 200)
        }
      });
      await executeSpecificRun(projectId, id, 14_000);
      const detail = await getRunDetail(projectId, id);
      return Response.json({ ok: true, runId: id, ...detail }, { headers: NO_STORE });
    }

    if (action === "quick_test") {
      const sample = await latestSampleForConnection(projectId, connectionId);
      const id = await startTestRun(projectId, connectionId, access.id, {
        source: payload.source === "published" ? "published" : "draft",
        mock: payload.mock === true,
        sample
      });
      await executeSpecificRun(projectId, id, 14_000);
      const detail = await getRunDetail(projectId, id);
      return Response.json({ ok: true, runId: id, ...detail }, { headers: NO_STORE });
    }

    if (action === "run_cancel") await cancelRun(projectId, runId, access.id);
    else if (action === "run_pause") await pauseRun(projectId, runId, access.id);
    else if (action === "run_resume") await resumeRun(projectId, runId, access.id);
    else if (action === "run_retry") await retryRun(projectId, runId, access.id);
    else if (action === "save_variable") {
      const secret = payload.secret === true;
      if (secret && !hasPermission(access.role, "models.manage")) return fail("برای مقدار محرمانه دسترسی مدیر لازم است.", 403);
      await saveVariable(projectId, access.id, {
        connectionId: connectionId || null,
        name: text(payload.name, 64),
        value: typeof payload.value === "string" ? payload.value : "",
        secret
      });
    } else if (action === "delete_variable") {
      await deleteVariable(projectId, text(payload.variableId, 80), access.id, hasPermission(access.role, "models.manage"));
    }
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return handle(error, "Workflow action failed:");
  }
}