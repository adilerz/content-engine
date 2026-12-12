"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Gate, Modal, Shell, Switch, Toast, useConfirm } from "@/components/ui";
import { BoardSkeleton } from "@/components/loading";
import { apiFetch, useResource } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";
import { STATUS_LABEL, type Branch, type Cfg, type NodeKind, type Snapshot } from "@/lib/graph-types";
import type { PipelineSnapshot, PipelineSource } from "@/lib/pipeline";
import { ConnectionMap, GraphCanvas, TONE } from "./graph-canvas";
import { AddStepModal } from "./add-step";
import { NodePanel } from "./node-panel";
import { BotsPanel } from "./bots-panel";
import { WorkflowPanel } from "./workflow-panel";
import { PipelineBoard } from "./pipeline-board";
import "./overview.css";
import "./pipeline.css";

type Result = Record<string, unknown> & { ok: boolean };
type ConnectionForm = { id: string; name: string; description: string };
type View = "live" | "flow" | "map";
type WfStatus = {
  published: { version: number } | null;
  dirty: boolean;
  issues: Array<{ level: "error" | "warn" }>;
  counts: Record<string, number>;
};

export function OverviewClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ tone: "ok" | "error"; message: string } | null>(null);
  const [view, setView] = useState<View>("live");
  const [connectionId, setConnectionId] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [zoom, setZoom] = useState(1);
  const [addCtx, setAddCtx] = useState<{ parent: string | null; key: number } | null>(null);
  const [botsOpen, setBotsOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [form, setForm] = useState<ConnectionForm | null>(null);

  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const endpoint = `${base}/graph`;

  const graph = useResource<Snapshot>(
    initData ? `graph:${projectId}` : null,
    () => apiFetch<Snapshot>(endpoint, { initData, projectId }),
    20_000
  );
  const pipeline = useResource<PipelineSnapshot>(
    initData ? `pipeline:${projectId}` : null,
    () => apiFetch<PipelineSnapshot>(`${base}/pipeline`, { initData, projectId }),
    10_000
  );
  const data = graph.data ?? null;
  const live = pipeline.data ?? null;
  const { mutate: mutateGraph } = graph;
  const { reload: reloadPipeline } = pipeline;

  const connection = useMemo(
    () => data?.connections.find((item) => item.id === connectionId) ?? data?.connections[0] ?? null,
    [data, connectionId]
  );
  const activeConnectionId = connection?.id ?? "";
  const wf = useResource<WfStatus>(
    initData && activeConnectionId ? `wf:${projectId}:${activeConnectionId}` : null,
    () => apiFetch<WfStatus>(`${base}/workflow?view=status&connectionId=${encodeURIComponent(activeConnectionId)}`, { initData, projectId }),
    20_000
  );
  const { reload: reloadWf } = wf;

  const node = connection?.nodes.find((item) => item.id === nodeId) ?? null;
  const can = (permission: string) => Boolean(data?.permissions.includes(permission));
  const canEdit = can("rules.manage");

  const refreshGraph = useCallback(async () => {
    if (!initData) return;
    const fresh = await apiFetch<Snapshot>(endpoint, { initData, projectId });
    mutateGraph(() => fresh);
  }, [endpoint, initData, mutateGraph, projectId]);

  const refreshAll = useCallback(() => {
    void refreshGraph().catch(() => undefined);
    void reloadPipeline();
    void reloadWf();
  }, [refreshGraph, reloadPipeline, reloadWf]);

  const act = useCallback(async (action: string, values: Record<string, unknown> = {}): Promise<Result | null> => {
    setBusy(true);
    try {
      const result = await apiFetch<Result>(endpoint, { method: "POST", initData, projectId, body: { action, ...values } });
      await refreshGraph();
      void reloadPipeline();
      void reloadWf();
      return result;
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "عملیات انجام نشد." });
      return null;
    } finally {
      setBusy(false);
    }
  }, [endpoint, initData, projectId, refreshGraph, reloadPipeline, reloadWf]);

  /* Keep the board live without hammering the database. */
  useEffect(() => {
    if (!initData) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void reloadPipeline();
      void reloadWf();
    };
    const timer = window.setInterval(tick, 20_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [initData, reloadPipeline, reloadWf]);

  useEffect(() => {
    if (connection && connection.id !== connectionId) setConnectionId(connection.id);
  }, [connection, connectionId]);

  useEffect(() => {
    setNodeId("");
  }, [connection?.id]);

  async function addNode(componentId: string, branch: Branch) {
    if (!connection || !addCtx) return;
    const result = await act("add_node", {
      connectionId: connection.id,
      componentId,
      parentNodeId: addCtx.parent || undefined,
      branch
    });
    if (result) {
      setAddCtx(null);
      if (typeof result.nodeId === "string") setNodeId(result.nodeId);
    }
  }

  async function createComponent(kind: NodeKind, name: string, config: Cfg): Promise<string | null> {
    const result = await act("create_component", { kind, name, config });
    return result && typeof result.componentId === "string" ? result.componentId : null;
  }

  async function submitConnection(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const result = form.id
      ? await act("update_connection", {
          connectionId: form.id,
          name: form.name,
          description: form.description,
          enabled: connection?.enabled ?? true
        })
      : await act("create_connection", { name: form.name, description: form.description });
    if (!result) return;
    if (typeof result.connectionId === "string") setConnectionId(result.connectionId);
    setForm(null);
    if (!form.id) setView("flow");
  }

  async function toggleEnabled(value: boolean) {
    if (!connection) return;
    await act("update_connection", {
      connectionId: connection.id,
      name: connection.name,
      description: connection.description,
      enabled: value
    });
  }

  async function runCheck() {
    if (!connection) return;
    const result = await act("check", { connectionId: connection.id });
    if (result) setToast({ tone: "ok", message: "بررسی سلامت انجام شد." });
  }

  async function removeConnection() {
    if (!connection) return;
    const confirmed = await ask({
      title: `Connection «${connection.name}» حذف شود؟`,
      description: "مراحل و اتصال‌های این Connection حذف می‌شوند. منبع‌ها، مقصدها و Botها دست‌نخورده می‌مانند.",
      confirmLabel: "حذف",
      danger: true
    });
    if (!confirmed) return;
    if (await act("delete_connection", { connectionId: connection.id })) setConnectionId("");
  }

  function openWorkflow(id: string) {
    setConnectionId(id);
    setView("flow");
  }

  /** Builds Source → AI → Destination(s) from the default pipeline, as an unpublished draft. */
  async function scaffold(source: PipelineSource) {
    if (!data || busy) return;
    const sourceComp = data.components.find((item) => item.kind === "source" && item.ref_id === source.id);
    if (!sourceComp) {
      setToast({ tone: "error", message: "مؤلفهٔ این منبع هنوز همگام نشده است؛ چند ثانیه بعد دوباره تلاش کن." });
      return;
    }
    const profile = data.profiles.find((item) => item.enabled);
    const agentComp = profile ? data.components.find((item) => item.kind === "ai_agent" && item.ref_id === profile.id) : undefined;
    const destComps = source.destinationIds.flatMap((id) => {
      const found = data.components.find((item) => item.kind === "destination" && item.ref_id === id);
      return found ? [found] : [];
    });
    if (destComps.length === 0) {
      setToast({ tone: "error", message: "هیچ مقصد فعالی برای این مسیر تعریف نشده است." });
      return;
    }

    const call = (values: Record<string, unknown>) =>
      apiFetch<Record<string, unknown>>(endpoint, { method: "POST", initData, projectId, body: values });

    setBusy(true);
    let createdId = "";
    try {
      const created = await call({
        action: "create_connection",
        name: `${source.name} · خط لوله`.slice(0, 80),
        description: "ساخته‌شده خودکار از مسیر پیش‌فرض. پیش از انتشار بررسی کن."
      });
      createdId = String(created.connectionId);
      const root = await call({ action: "add_node", connectionId: createdId, componentId: sourceComp.id });
      let parentId = String(root.nodeId);
      if (agentComp) {
        const agent = await call({ action: "add_node", connectionId: createdId, componentId: agentComp.id, parentNodeId: parentId });
        parentId = String(agent.nodeId);
      }
      for (const destination of destComps) {
        await call({
          action: "add_node",
          connectionId: createdId,
          componentId: destination.id,
          parentNodeId: parentId,
          config: { mode: source.route === "auto" ? "publish" : "review" }
        });
      }
      await refreshGraph();
      void reloadPipeline();
      setConnectionId(createdId);
      setView("flow");
      setFlowOpen(true);
      setToast({ tone: "ok", message: "Connection ساخته شد. اعتبارسنجی کن و منتشرش کن تا روی خبرها اجرا شود." });
    } catch (reason) {
      if (createdId) await refreshGraph().catch(() => undefined);
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "ساخت Connection انجام نشد." });
    } finally {
      setBusy(false);
    }
  }

  if (telegramStatus === "outside") return <Gate />;

  const inbound = data && connection ? data.links.filter((link) => link.to_connection_id === connection.id) : [];
  const outbound = data && connection ? data.links.filter((link) => link.from_connection_id === connection.id) : [];
  const nameOf = (id: string) => data?.connections.find((item) => item.id === id)?.name || "نامشخص";
  const panelOpen = view === "flow" && Boolean(node);

  const published = wf.data?.published ?? null;
  const wfErrors = wf.data?.issues.filter((issue) => issue.level === "error").length ?? 0;
  const banner = !connection || !wf.data
    ? null
    : !published
      ? {
          tone: "warn",
          title: "منتشر نشده است؛ هنوز روی هیچ خبری اجرا نمی‌شود",
          text: "تا وقتی منتشر نشود، خبرهای این منبع از مسیر پیش‌فرض (AI، بازبینی) رد می‌شوند و در این جریان دیده نمی‌شوند.",
          action: "اعتبارسنجی و انتشار"
        }
      : !connection.enabled
        ? { tone: "warn", title: "Connection غیرفعال است", text: "نسخهٔ منتشرشده وجود دارد ولی تا فعال نشود اجرا نمی‌شود.", action: "مشاهده" }
        : wf.data.dirty
          ? { tone: "info", title: "تغییرات منتشرنشده دارد", text: `اجرای زنده هنوز از نسخهٔ ${published.version.toLocaleString("fa-IR")} است.`, action: "انتشار تغییرات" }
          : null;

  const flowLoading = !initData || (graph.loading && !data);
  const stats = live?.nodeStats;

  return (
    <Shell title="نمای کلی" busy={graph.loading || pipeline.loading || busy}>
      <div className="ov" data-view={view}>
        <div className="ov-bar">
          <div className="ce-seg" role="tablist" aria-label="نما">
            <button type="button" role="tab" aria-selected={view === "live"} onClick={() => setView("live")}>نمای زنده</button>
            <button type="button" role="tab" aria-selected={view === "flow"} onClick={() => setView("flow")}>Connectionها</button>
            <button type="button" role="tab" aria-selected={view === "map"} onClick={() => setView("map")}>نقشهٔ ارتباط</button>
          </div>

          {view === "flow" && (
            <div className="ov-tabs" role="tablist" aria-label="Connectionها">
              {data?.connections.map((item) => (
                <button
                  type="button"
                  role="tab"
                  key={item.id}
                  className="ov-tab"
                  aria-selected={connection?.id === item.id}
                  onClick={() => setConnectionId(item.id)}
                >
                  <i className="ov-dot" data-status={item.status} />
                  {item.name}
                </button>
              ))}
              {canEdit && (
                <button type="button" className="ov-tab ov-tab-add" onClick={() => setForm({ id: "", name: "", description: "" })}>
                  <Icon name="plus" size={14} />
                  Connection جدید
                </button>
              )}
            </div>
          )}

          <div className="ov-tools" style={{ marginInlineStart: "auto" }}>
            <span className="pl-live" title="به‌روزرسانی خودکار هر ۲۰ ثانیه" data-busy={pipeline.validating ? "true" : undefined}><i />زنده</span>
            <button type="button" className={`ce-icon-btn${pipeline.validating ? " is-spinning" : ""}`} onClick={refreshAll} aria-label="تازه‌سازی">
              <Icon name="refresh" size={16} />
            </button>
            <button type="button" className="ce-btn ce-btn-sm" onClick={() => setBotsOpen(true)} disabled={!data}>
              <Icon name="key" size={14} />
              Botها
            </button>
            {view === "flow" && (
              <>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.1).toFixed(2)))} aria-label="کوچک‌نمایی">−</button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom(1)} aria-label="بازنشانی اندازه"><Icon name="search" size={15} /></button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.min(1.5, +(value + 0.1).toFixed(2)))} aria-label="بزرگ‌نمایی">+</button>
              </>
            )}
          </div>
        </div>

        {/* ───── Live view ───── */}
        {view === "live" && (
          !initData || (pipeline.loading && !live) ? (
            <BoardSkeleton />
          ) : live ? (
            <PipelineBoard
              data={live}
              projectId={projectId}
              canEdit={canEdit}
              busy={busy}
              onOpenWorkflow={openWorkflow}
              onScaffold={(source) => void scaffold(source)}
            />
          ) : (
            <div className="ov-empty">
              <b>بارگذاری وضعیت زنده انجام نشد</b>
              <p>{pipeline.error || "ارتباط با سرور برقرار نشد."}</p>
              <button type="button" className="ce-btn" onClick={refreshAll}>تلاش مجدد</button>
            </div>
          )
        )}

        {/* ───── Flow / map views ───── */}
        {view !== "live" && flowLoading && <BoardSkeleton />}

        {view !== "live" && !data && !flowLoading && (
          <div className="ov-empty">
            <b>بارگذاری انجام نشد</b>
            <p>{graph.error || "ارتباط با سرور برقرار نشد."}</p>
            <button type="button" className="ce-btn" onClick={refreshAll}>تلاش مجدد</button>
          </div>
        )}

        {view !== "live" && data && data.connections.length === 0 && (
          <div className="ov-empty">
            <span className="ce-empty-icon"><Icon name="layers" size={20} /></span>
            <b>هنوز Connectionی ساخته نشده است</b>
            <p>خبرها در حال حاضر از مسیر پیش‌فرض می‌روند. از «نمای زنده» روی «ساخت Connection» بزن تا همان مسیر به‌صورت گراف ساخته شود، یا از صفر شروع کن.</p>
            <div className="ce-actions">
              <button type="button" className="ce-btn" onClick={() => setView("live")}>رفتن به نمای زنده</button>
              {canEdit && (
                <button type="button" className="ce-btn ce-btn-primary" onClick={() => setForm({ id: "", name: "", description: "" })}>
                  <Icon name="plus" size={14} />
                  ساخت اولین Connection
                </button>
              )}
            </div>
          </div>
        )}

        {view !== "live" && data && connection && (
          <>
            <div className="ov-head">
              <div>
                <h1>{connection.name}</h1>
                <p>{connection.description || "بدون توضیح"}</p>
              </div>
              <div className="ov-head-side">
                <Badge tone={TONE[connection.status]} dot>{STATUS_LABEL[connection.status]}</Badge>
                {wf.data && (
                  <Badge tone={published ? (wf.data.dirty ? "warn" : "ok") : "neutral"} dot>
                    {published ? `نسخه ${published.version.toLocaleString("fa-IR")}${wf.data.dirty ? " · تغییر منتشرنشده" : ""}` : "منتشر نشده"}
                  </Badge>
                )}
                {wfErrors > 0 && <Badge tone="err" dot>{wfErrors.toLocaleString("fa-IR")} خطای اعتبارسنجی</Badge>}
                {canEdit && (
                  <Switch
                    checked={connection.enabled}
                    disabled={busy}
                    onChange={(value) => void toggleEnabled(value)}
                    ariaLabel="فعال بودن Connection"
                    label={connection.enabled ? "فعال" : "غیرفعال"}
                  />
                )}
                <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => setFlowOpen(true)}>
                  <Icon name="spark" size={13} />
                  اجرا و انتشار
                </button>
                {canEdit && (
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void runCheck()}>
                    <Icon name="refresh" size={13} />
                    بررسی سلامت
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="ce-btn ce-btn-sm"
                    onClick={() => setForm({ id: connection.id, name: connection.name, description: connection.description })}
                  >
                    <Icon name="edit" size={13} />
                    ویرایش
                  </button>
                )}
                {canEdit && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeConnection()} aria-label="حذف Connection">
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </div>

            {banner && (
              <div className="ov-banner" data-tone={banner.tone}>
                <Icon name="alert" size={16} />
                <div><b>{banner.title}</b><p>{banner.text}</p></div>
                <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => setFlowOpen(true)}>{banner.action}</button>
              </div>
            )}

            {(connection.issues.length > 0 || inbound.length > 0 || outbound.length > 0) && (
              <div className="ov-chips">
                {connection.issues.map((issue) => (
                  <span className="ov-chip" data-tone="warn" key={issue}>
                    <Icon name="alert" size={12} />
                    {issue}
                  </span>
                ))}
                {inbound.map((link) => (
                  <span className="ov-chip" key={link.id}>
                    <Icon name="forward" size={12} />
                    ورودی از {nameOf(link.from_connection_id)}
                  </span>
                ))}
                {outbound.map((link) => (
                  <span className="ov-chip" key={link.id}>
                    <Icon name="send" size={12} />
                    خروجی به {nameOf(link.to_connection_id)}
                  </span>
                ))}
              </div>
            )}

            <div className="ov-stage" data-panel={panelOpen ? "open" : undefined}>
              {view === "flow" ? (
                <GraphCanvas
                  connection={connection}
                  selectedId={nodeId}
                  zoom={zoom}
                  canEdit={canEdit}
                  stats={published ? stats : undefined}
                  onSelect={setNodeId}
                  onAdd={(parent) => setAddCtx({ parent, key: Date.now() })}
                />
              ) : (
                <ConnectionMap
                  data={data}
                  selectedId={connection.id}
                  onSelect={(id) => {
                    setConnectionId(id);
                    setView("flow");
                  }}
                />
              )}
              {panelOpen && node && (
                <NodePanel
                  key={node.id}
                  node={node}
                  connection={connection}
                  data={data}
                  busy={busy}
                  onClose={() => setNodeId("")}
                  onAct={act}
                />
              )}
            </div>
          </>
        )}
      </div>

      {data && connection && addCtx && (
        <AddStepModal
          key={addCtx.key}
          open
          parentId={addCtx.parent}
          data={data}
          connection={connection}
          projectId={projectId}
          busy={busy}
          onClose={() => setAddCtx(null)}
          onAdd={addNode}
          onCreate={createComponent}
        />
      )}

      {data && (
        <BotsPanel
          open={botsOpen}
          data={data}
          busy={busy}
          canManage={can("destinations.manage")}
          onClose={() => setBotsOpen(false)}
          onAct={act}
        />
      )}

      {data && connection && (
        <WorkflowPanel
          open={flowOpen}
          projectId={projectId}
          initData={initData}
          connectionId={connection.id}
          canEdit={canEdit}
          canSecrets={can("models.manage")}
          onClose={() => setFlowOpen(false)}
          onChanged={async (id) => {
            await refreshGraph();
            void reloadPipeline();
            void reloadWf();
            if (id) setConnectionId(id);
          }}
        />
      )}

      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        onSubmit={submitConnection}
        title={form?.id ? "ویرایش Connection" : "Connection جدید"}
        description="هر Connection یک جریان مستقل از دریافت تا انتشار است."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={() => setForm(null)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              {form?.id ? "ذخیره" : "ساخت"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <label className="ce-field">
            <span className="ce-label">نام</span>
            <input
              className="ce-input"
              value={form?.name || ""}
              onChange={(event) => setForm((current) => (current ? { ...current, name: event.target.value } : current))}
              maxLength={80}
              required
            />
          </label>
          <label className="ce-field">
            <span className="ce-label">توضیح <small>اختیاری</small></span>
            <textarea
              className="ce-textarea"
              dir="auto"
              rows={3}
              value={form?.description || ""}
              onChange={(event) => setForm((current) => (current ? { ...current, description: event.target.value } : current))}
              maxLength={300}
            />
          </label>
        </div>
      </Modal>

      {dialog}

      {toast && <Toast tone={toast.tone} message={toast.message} onClose={() => setToast(null)} />}
    </Shell>
  );
}