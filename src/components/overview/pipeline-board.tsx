"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Badge, Card, Empty, Stat } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { fa } from "@/lib/format";
import type { PipelineDestination, PipelineSnapshot, PipelineSource } from "@/lib/pipeline";
import "./pipeline.css";

const rtf = new Intl.RelativeTimeFormat("fa", { numeric: "auto" });

function ago(value: string | null): string {
  if (!value) return "—";
  const diff = Date.parse(value) - Date.now();
  if (Number.isNaN(diff)) return "—";
  if (Math.abs(diff) < 45_000) return "همین حالا";
  const minutes = Math.round(diff / 60_000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(diff / 3_600_000);
  if (Math.abs(hours) < 48) return rtf.format(hours, "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

const STATUS_LABEL: Record<string, string> = {
  discovered: "در صف پردازش",
  processing: "در حال پردازش",
  processing_failed: "خطای پردازش",
  review_sending: "در حال آماده‌سازی",
  pending_review: "در انتظار بازبینی",
  scheduled: "در صف انتشار",
  publishing: "در حال انتشار",
  published: "منتشر شد",
  rejected: "رد شد",
  filtered: "فیلتر شد"
};

function statusTone(status: string): Tone {
  if (status === "published") return "ok";
  if (status === "pending_review") return "warn";
  if (status === "rejected" || status === "processing_failed") return "err";
  if (["processing", "discovered", "review_sending", "publishing", "scheduled"].includes(status)) return "info";
  return "neutral";
}

function sourceState(source: PipelineSource): { tone: Tone; label: string } {
  if (!source.enabled) return { tone: "neutral", label: "غیرفعال" };
  if (source.status === "failed") return { tone: "err", label: "خطا در دریافت" };
  if (source.status === "success") return { tone: "ok", label: "سالم" };
  return { tone: "neutral", label: "هنوز دریافت نشده" };
}

function destinationTone(item: PipelineDestination): Tone {
  if (!item.enabled) return "neutral";
  if (item.status === "error") return "err";
  if (item.status === "ok") return "ok";
  return "neutral";
}

function Stage({ tone = "neutral", icon, title, label, actions, children }: {
  tone?: Tone;
  icon: IconName;
  title: string;
  label?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="pl-stage" data-tone={tone}>
      <header className="pl-stage-head">
        <span className="pl-stage-icon"><Icon name={icon} size={16} /></span>
        <b title={title}>{title}</b>
        {label}
      </header>
      <div className="pl-stage-body">{children}</div>
      {actions && <footer className="pl-stage-actions">{actions}</footer>}
    </div>
  );
}

function Metrics({ items }: { items: Array<[string, number, Tone?]> }) {
  return (
    <dl className="pl-metrics">
      {items.map(([label, value, tone]) => (
        <div key={label} data-tone={value > 0 ? tone : undefined}>
          <dd>{fa(value)}</dd>
          <dt>{label}</dt>
        </div>
      ))}
    </dl>
  );
}

function Arrow() {
  return <i className="pl-arrow" aria-hidden="true"><Icon name="forward" size={16} /></i>;
}

type BoardProps = {
  data: PipelineSnapshot;
  projectId: string;
  canEdit: boolean;
  busy: boolean;
  onOpenWorkflow: (connectionId: string) => void;
  onScaffold: (source: PipelineSource) => void;
};

function Lane({ source, data, projectId, canEdit, busy, onOpenWorkflow, onScaffold }: BoardProps & { source: PipelineSource }) {
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const state = sourceState(source);
  const destinations = source.destinationIds
    .map((id) => data.destinations.find((item) => item.id === id))
    .filter((item): item is PipelineDestination => Boolean(item));
  const usable = data.profiles.filter((item) => item.usable);
  const aiOk = data.switches.aiReady;

  return (
    <article className="pl-lane" data-off={source.enabled ? undefined : "true"}>
      <Stage
        tone={state.tone}
        icon="rss"
        title={source.name}
        label={<Badge tone={state.tone} dot>{state.label}</Badge>}
        actions={<Link className="ce-btn ce-btn-sm" href={`${base}/sources`}>تنظیم منبع</Link>}
      >
        <div className="pl-line"><span>آخرین دریافت</span><b>{ago(source.lastFetchedAt)}</b></div>
        <div className="pl-line"><span>دریافت بعدی</span><b>{source.enabled ? ago(source.nextFetchAt) : "—"}</b></div>
        <div className="pl-line"><span>بازهٔ بررسی</span><b>{fa(source.intervalMinutes)} دقیقه</b></div>
        <Metrics items={[["جدید · ۲۴س", source.received24h, "ok"], ["اسکن آخر", source.lastItems], ["فیلتر · ۲۴س", source.filtered24h]]} />
        {source.error && <p className="ce-note-err">{source.error}</p>}
      </Stage>

      <Arrow />

      {source.route === "workflow" && source.workflow ? (
        <Stage
          tone="info"
          icon="layers"
          title="Workflow"
          label={<Badge tone="info" dot>{source.workflow.version ? `نسخه ${fa(source.workflow.version)}` : "منتشرشده"}</Badge>}
          actions={<button type="button" className="ce-btn ce-btn-sm" onClick={() => onOpenWorkflow(source.workflow!.id)}>باز کردن جریان</button>}
        >
          <p>{source.workflow.name}</p>
          <Metrics items={[["در پردازش", source.processing, "info"], ["خطا", source.failed, "err"]]} />
        </Stage>
      ) : (
        <Stage
          tone={aiOk ? "ok" : "err"}
          icon="cpu"
          title="پیش‌نویس AI"
          label={<Badge tone={aiOk ? "ok" : "err"} dot>{aiOk ? "آماده" : "بدون AI"}</Badge>}
          actions={
            <>
              {canEdit && source.enabled && (
                <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy} onClick={() => onScaffold(source)}>
                  <Icon name="plus" size={13} />
                  ساخت Connection
                </button>
              )}
              <Link className="ce-btn ce-btn-sm" href={`${base}/models`}>مدل‌ها</Link>
            </>
          }
        >
          {usable.length > 0 ? (
            <div className="pl-pills">
              {usable.slice(0, 3).map((profile) => (
                <span className="pl-pill" data-tone="ok" key={profile.id} title={profile.model}><i /><span>{profile.name}</span></span>
              ))}
            </div>
          ) : (
            <p>پروفایل AI فعالی پیدا نشد.</p>
          )}
          <p>مسیر پیش‌فرض: ترجمه و خلاصه با قوانین پرامپت پروژه.</p>
          <Metrics items={[["در پردازش", source.processing, "info"], ["خطا", source.failed, "err"]]} />
        </Stage>
      )}

      <Arrow />

      {source.route === "workflow" ? (
        <Stage tone="info" icon="sliders" title="طبق Workflow" actions={<Link className="ce-btn ce-btn-sm" href={`${base}/queue`}>میز خبر</Link>}>
          <p>نحوهٔ تحویل (بازبینی یا انتشار) در مرحلهٔ «مقصد» Workflow تعیین می‌شود.</p>
          <Metrics items={[["منتظر بازبینی", source.review, "warn"]]} />
        </Stage>
      ) : source.route === "auto" ? (
        <Stage tone="ok" icon="send" title="انتشار خودکار" label={<Badge tone="ok" dot>فعال</Badge>}>
          <p>بدون بازبینی انسانی؛ سقف‌ها و ساعت مجاز هر مقصد رعایت می‌شود.</p>
        </Stage>
      ) : (
        <Stage
          tone={data.reviewChat ? "warn" : "err"}
          icon="inbox"
          title="بازبینی دستی"
          label={<Badge tone={data.reviewChat ? "ok" : "err"} dot>{data.reviewChat ? "چت تنظیم شد" : "بدون چت"}</Badge>}
          actions={<Link className="ce-btn ce-btn-sm" href={`${base}/queue`}>میز خبر</Link>}
        >
          <p className="ce-mono" dir="ltr">{data.reviewChat || "review chat is not configured"}</p>
          <Metrics items={[["منتظر بازبینی", source.review, "warn"]]} />
        </Stage>
      )}

      <Arrow />

      <Stage
        tone={destinations.some((item) => destinationTone(item) === "err") ? "err" : destinations.length || source.route === "workflow" ? "ok" : "warn"}
        icon="send"
        title="مقصدها"
        actions={<Link className="ce-btn ce-btn-sm" href={`${base}/control`}>مقصدها و قوانین</Link>}
      >
        {source.route === "workflow" ? (
          <p>مقصدها در مراحل Workflow تعریف شده‌اند.</p>
        ) : destinations.length > 0 ? (
          <div className="pl-pills">
            {destinations.map((item) => (
              <span className="pl-pill" data-tone={destinationTone(item)} key={item.id} title={item.error || item.chatId}>
                <i /><span>{item.name}</span>
              </span>
            ))}
          </div>
        ) : (
          <p>هیچ مقصد فعالی برای این منبع پیدا نشد.</p>
        )}
        <Metrics items={[["صف انتشار", source.scheduled, "info"], ["منتشر · ۲۴س", source.published24h, "ok"]]} />
      </Stage>
    </article>
  );
}

export function PipelineBoard(props: BoardProps) {
  const { data, projectId } = props;
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const totals = data.totals;
  const runTotal = Object.values(data.runs24h).reduce((sum, value) => sum + value, 0);
  const runFailed = (data.runs24h.failed || 0) + (data.runs24h.cancelled || 0);
  const tickTone: Tone = !data.project.lastTickAt || Date.now() - Date.parse(data.project.lastTickAt) > 20 * 60_000 ? "warn" : "ok";
  const projectTone: Tone = data.project.status === "active" ? "ok" : data.project.status === "paused" ? "warn" : "info";
  const projectLabel = data.project.status === "active" ? "فعال" : data.project.status === "paused" ? "متوقف" : "در حال راه‌اندازی";

  return (
    <div className="pl">
      <div className="pl-kpis">
        <Stat label="دریافت‌شده · ۲۴ ساعت" value={fa(totals.received24h)} note={`${fa(totals.filtered24h)} فیلترشده`} />
        <Stat label="در پردازش" value={fa(totals.processing)} note={totals.attention ? `${fa(totals.attention)} نیازمند توجه` : "بدون خطا"} />
        <Stat label="منتظر بازبینی" value={fa(totals.review)} note="در انتظار تصمیم تو" />
        <Stat label="صف انتشار" value={fa(totals.scheduled)} note="طبق سقف مقصدها" />
        <Stat label="منتشرشده · ۲۴ ساعت" value={fa(totals.published24h)} note="در همهٔ مقصدها" />
        <Stat label="اجرای Workflow" value={fa(runTotal)} note={runFailed ? `${fa(runFailed)} ناموفق` : "۲۴ ساعت اخیر"} />
      </div>

      <div className="pl-chips">
        <span className="pl-chip" data-tone={projectTone}><i />پروژه: <b>{projectLabel}</b></span>
        <span className="pl-chip" data-tone={tickTone}><i />زمان‌بند: <b>{ago(data.project.lastTickAt)}</b></span>
        <span className="pl-chip" data-tone={data.switches.aiReady ? "ok" : "err"}><i />AI: <b>{data.switches.aiReady ? "آماده" : "غیرفعال"}</b></span>
        <span className="pl-chip" data-tone={data.switches.autoPublish ? "ok" : "neutral"}><i />انتشار خودکار: <b>{data.switches.autoPublish ? "روشن" : "خاموش"}</b></span>
        <span className="pl-chip" data-tone={data.switches.killSwitch ? "err" : "ok"}><i />Kill Switch: <b>{data.switches.killSwitch ? "روشن" : "خاموش"}</b></span>
        <span className="pl-chip" data-tone={data.reviewChat ? "ok" : "warn"}><i />چت بازبینی: <b>{data.reviewChat ? "تنظیم شد" : "ندارد"}</b></span>
      </div>

      <Card
        title={data.issues.length ? `نیازمند توجه (${fa(data.issues.length)})` : "وضعیت سلامت"}
        description={data.issues.length ? "مواردی که روی دریافت یا انتشار خبر اثر دارند." : undefined}
        flush
      >
        {data.issues.length === 0 ? (
          <div className="pl-issue" data-level="ok"><i className="pl-issue-dot" style={{ background: "var(--ok)" }} /><span>همهٔ بخش‌ها سالم‌اند و مسیر خبر کامل است.</span></div>
        ) : (
          data.issues.map((issue, index) => (
            <Link href={issue.href} className="pl-issue" data-level={issue.level} key={`${index}-${issue.message}`}>
              <i className="pl-issue-dot" />
              <span>{issue.message}</span>
              <Icon name="forward" size={14} />
            </Link>
          ))
        )}
      </Card>

      <div className="pl-head">
        <div>
          <h2>مسیر زندهٔ خبر</h2>
          <p>برای هر منبع: دریافت، پردازش، تأیید و مقصد، همان‌طور که واقعاً اجرا می‌شود.</p>
        </div>
      </div>

      {data.sources.length === 0 ? (
        <Card flush>
          <Empty title="هنوز منبعی ثبت نشده است" icon="rss">
            اولین منبع RSS را از <Link href={`${base}/sources`} style={{ color: "var(--brand)" }}>منابع خبری</Link> اضافه کن تا مسیر اینجا ساخته شود.
          </Empty>
        </Card>
      ) : (
        <div className="pl-board">
          <div className="pl-cols">
            <span>منبع</span><i /><span>پردازش</span><i /><span>تأیید</span><i /><span>مقصد</span>
          </div>
          {data.sources.map((source) => <Lane key={source.id} source={source} {...props} />)}
        </div>
      )}

      <Card title="آخرین رویدادهای خبر" description="جدیدترین تغییر وضعیت‌ها در این پروژه." flush>
        {data.recent.length === 0 ? (
          <Empty title="هنوز خبری دریافت نشده است" icon="inbox" />
        ) : (
          data.recent.map((item) => (
            <div className="ce-event" key={item.id}>
              <Badge tone={statusTone(item.status)} dot>{STATUS_LABEL[item.status] || item.status}</Badge>
              <div>
                <strong dir="auto">{item.title}</strong>
                <p className="ce-sub">{item.source || "منبع خبری"} · {ago(item.updatedAt)}</p>
                {item.error && <p className="ce-note-err">{item.error}</p>}
              </div>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}