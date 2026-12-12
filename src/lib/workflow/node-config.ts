import type { Cfg, RuntimeOptions } from "@/lib/workflow/types";

export const EXTENDED_KINDS = ["transform", "merge", "variable", "http"] as const;
export type ExtendedKind = (typeof EXTENDED_KINDS)[number];

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+){0,3}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HEADER = /^[A-Za-z0-9-]{1,40}$/;

export function isExtendedKind(kind: string): kind is ExtendedKind {
  return (EXTENDED_KINDS as readonly string[]).includes(kind);
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function record(value: unknown): Cfg {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Cfg : {};
}

function entries(value: unknown, max: number): Cfg[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Cfg => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry)).slice(0, max)
    : [];
}

function checkRegex(pattern: string): void {
  if (!pattern || pattern.length > 200) throw new Error("عبارت منظم خالی یا بیش از حد طولانی است.");
  try { new RegExp(pattern, "gi"); } catch { throw new Error("عبارت منظم معتبر نیست."); }
}

export function sanitizeRuntime(value: unknown): RuntimeOptions {
  const input = record(value);
  const retries = Number(input.retries);
  const timeout = Number(input.timeoutSeconds);
  return {
    retries: Number.isInteger(retries) && retries >= 0 && retries <= 5 ? retries : 1,
    timeoutSeconds: Number.isInteger(timeout) && timeout >= 3 && timeout <= 60 ? timeout : 0,
    onError: input.onError === "continue" ? "continue" : "fail"
  };
}

export function sanitizeLocals(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, template] of Object.entries(record(value)).slice(0, 10)) {
    if (NAME.test(name)) result[name] = str(template, 500);
  }
  return result;
}

export function sanitizeAgentNode(input: Cfg): Cfg {
  const target = input.target === "field" ? "field" : "draft";
  const field = str(input.field, 60);
  if (target === "field" && !FIELD.test(field)) throw new Error("نام فیلد خروجی عامل AI معتبر نیست.");
  return {
    task: input.task === "custom" ? "custom" : "rewrite",
    target,
    field: target === "field" ? field : "",
    instruction: str(input.instruction, 1000)
  };
}

export function sanitizeExtendedConfig(kind: ExtendedKind, input: Cfg): Cfg {
  if (kind === "merge") {
    const strategy = str(input.strategy, 20);
    return { strategy: ["merge", "concat_body", "first", "last"].includes(strategy) ? strategy : "merge" };
  }

  if (kind === "variable") {
    const assignments = entries(input.assignments, 20)
      .map((entry) => ({ name: str(entry.name, 64), value: str(entry.value, 1000) }))
      .filter((entry) => entry.name);
    if (assignments.length === 0) throw new Error("حداقل یک متغیر تعریف کن.");
    if (assignments.some((entry) => !NAME.test(entry.name))) throw new Error("نام متغیر فقط می‌تواند شامل حروف انگلیسی، عدد و _ باشد.");
    return { assignments };
  }

  if (kind === "transform") {
    const mappings = entries(input.mappings, 20)
      .map((entry) => ({ field: str(entry.field, 80), value: str(entry.value, 1000) }))
      .filter((entry) => entry.field);
    const replacements = entries(input.replacements, 10)
      .map((entry) => ({ field: str(entry.field, 80), pattern: str(entry.pattern, 200), with: str(entry.with, 500) }))
      .filter((entry) => entry.field || entry.pattern);
    if (mappings.length === 0 && replacements.length === 0) throw new Error("حداقل یک نگاشت یا جایگزینی تعریف کن.");
    if ([...mappings, ...replacements].some((entry) => !FIELD.test(entry.field))) throw new Error("نام فیلد معتبر نیست.");
    for (const entry of replacements) checkRegex(entry.pattern);
    return { mappings, replacements };
  }

  const url = str(input.url, 2000);
  if (!url.startsWith("https://") && !url.startsWith("{{")) throw new Error("آدرس باید HTTPS باشد.");
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(record(input.headers)).slice(0, 10)) {
    if (!HEADER.test(name)) throw new Error(`نام هدر معتبر نیست: ${name}`);
    headers[name] = str(value, 500);
  }
  const target = str(input.target, 60) || "http";
  if (!NAME.test(target) || target === "vars" || target === "media") throw new Error("نام فیلد خروجی HTTP معتبر نیست.");
  return {
    url,
    method: input.method === "POST" ? "POST" : "GET",
    headers,
    body: str(input.body, 4000),
    responsePath: str(input.responsePath, 120),
    target,
    failOnStatus: input.failOnStatus !== false
  };
}