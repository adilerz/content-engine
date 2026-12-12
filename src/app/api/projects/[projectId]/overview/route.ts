import { authorizeProject } from "@/lib/workspaces";
import { loadOverview } from "@/lib/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);
    const snapshot = await loadOverview(projectId);
    if (!snapshot) return fail("پروژه پیدا نشد.", 404);
    return Response.json(snapshot, { headers: NO_STORE });
  } catch (error) {
    console.error("Overview snapshot failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری نمای کلی انجام نشد.", 500);
  }
}
