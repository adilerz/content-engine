import type { Scope } from "@/lib/workflow/types";

const EXPRESSION = /\{\{\s*([^{}]+?)\s*\}\}/g;
const WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

export const FILTERS = ["upper", "lower", "trim", "truncate", "default", "json", "length", "replace", "first", "join"];
export const OPERATORS = ["eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "regex", "gt", "gte", "lt", "lte", "empty", "not_empty", "in"];

export function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value); } catch { return ""; }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  const quoted = trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")));
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

export function getPath(source: unknown, path: string): unknown {
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").map((part) => part.trim()).filter(Boolean);
  let current: unknown = source;
  for (const part of parts) {
    if (UNSAFE.has(part) || current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => UNSAFE.has(part))) throw new Error("مسیر فیلد معتبر نیست.");
  let current = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const key = parts[index];
    const next = current[key];
    if (!next || typeof next !== "object" || Array.isArray(next)) current[key] = {};
    current = current[key] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function applyFilter(value: unknown, name: string, arg: string): unknown {
  if (name === "upper") return text(value).toUpperCase();
  if (name === "lower") return text(value).toLowerCase();
  if (name === "trim") return text(value).trim();
  if (name === "truncate") {
    const limit = Number(arg);
    return Number.isInteger(limit) && limit > 0 ? text(value).slice(0, limit) : text(value);
  }
  if (name === "default") return value === undefined || value === null || value === "" ? arg : value;
  if (name === "json") return JSON.stringify(value ?? null);
  if (name === "length") {
    if (typeof value === "string" || Array.isArray(value)) return value.length;
    return value && typeof value === "object" ? Object.keys(value).length : 0;
  }
  if (name === "replace") {
    const [from, to = ""] = arg.split("=>");
    return from ? text(value).split(from).join(to) : text(value);
  }
  if (name === "first") return Array.isArray(value) ? value[0] : value;
  if (name === "join") return Array.isArray(value) ? value.map(text).join(arg || ", ") : text(value);
  throw new Error(`فیلتر ناشناخته: ${name}`);
}

function evaluate(expression: string, scope: Scope): unknown {
  const [head, ...filters] = expression.split("|");
  const path = head.trim();
  let value: unknown = /^(["']).*\1$/.test(path) ? unquote(path) : getPath(scope, path);
  for (const filter of filters) {
    const index = filter.indexOf(":");
    const name = (index === -1 ? filter : filter.slice(0, index)).trim();
    const arg = index === -1 ? "" : unquote(filter.slice(index + 1));
    value = applyFilter(value, name, arg);
  }
  return value;
}

export function renderString(template: string, scope: Scope): string {
  if (template.length > 20_000) throw new Error("قالب بیش از حد طولانی است.");
  return template.replace(EXPRESSION, (_match, expression: string) => text(evaluate(expression, scope)));
}

export function renderValue(template: string, scope: Scope): unknown {
  const whole = WHOLE.exec(template);
  if (whole) return evaluate(whole[1], scope);
  return renderString(template, scope);
}

export function templateErrors(value: string): string[] {
  const errors: string[] = [];
  const opens = (value.match(/\{\{/g) || []).length;
  const closes = (value.match(/\}\}/g) || []).length;
  if (opens !== closes) errors.push("آکولادهای قالب متعادل نیستند.");
  for (const match of value.matchAll(EXPRESSION)) {
    for (const filter of match[1].split("|").slice(1)) {
      const name = filter.split(":")[0].trim();
      if (!FILTERS.includes(name)) errors.push(`فیلتر ناشناخته: ${name}`);
    }
  }
  return errors;
}

export type Condition = { left: string; op: string; right?: string; caseSensitive?: boolean };

export function compare(left: unknown, op: string, right: unknown, caseSensitive = false): boolean {
  const a = text(left);
  const b = text(right);
  const x = caseSensitive ? a : a.toLowerCase();
  const y = caseSensitive ? b : b.toLowerCase();
  if (op === "eq") return x === y;
  if (op === "neq") return x !== y;
  if (op === "contains") return x.includes(y);
  if (op === "not_contains") return !x.includes(y);
  if (op === "starts_with") return x.startsWith(y);
  if (op === "ends_with") return x.endsWith(y);
  if (op === "empty") return a.trim() === "";
  if (op === "not_empty") return a.trim() !== "";
  if (op === "in") return y.split(",").map((entry) => entry.trim()).includes(x);
  if (op === "regex") {
    if (b.length > 300) throw new Error("عبارت منظم بیش از حد طولانی است.");
    return new RegExp(b, caseSensitive ? "" : "i").test(a.slice(0, 20_000));
  }
  const numberA = Number(a);
  const numberB = Number(b);
  if (Number.isNaN(numberA) || Number.isNaN(numberB)) return false;
  if (op === "gt") return numberA > numberB;
  if (op === "gte") return numberA >= numberB;
  if (op === "lt") return numberA < numberB;
  if (op === "lte") return numberA <= numberB;
  throw new Error(`عملگر ناشناخته: ${op}`);
}

export function evaluateConditions(conditions: Condition[], combinator: "and" | "or", scope: Scope): boolean {
  const results = conditions.map((condition) =>
    compare(renderValue(condition.left, scope), condition.op, renderValue(text(condition.right), scope), condition.caseSensitive === true)
  );
  return combinator === "or" ? results.some(Boolean) : results.every(Boolean);
}