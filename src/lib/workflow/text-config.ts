function lines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function split(line: string, separator: string): [string, string] {
  const index = line.indexOf(separator);
  return index === -1 ? [line.trim(), ""] : [line.slice(0, index).trim(), line.slice(index + separator.length).trim()];
}

function list(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    : [];
}

export function parseMappings(value: string): Array<{ field: string; value: string }> {
  return lines(value).map((line) => {
    const [field, template] = split(line, "=");
    return { field, value: template };
  });
}

export function formatMappings(value: unknown): string {
  return list(value).map((entry) => `${String(entry.field ?? "")} = ${String(entry.value ?? "")}`).join("\n");
}

export function parseAssignments(value: string): Array<{ name: string; value: string }> {
  return lines(value).map((line) => {
    const [name, template] = split(line, "=");
    return { name, value: template };
  });
}

export function formatAssignments(value: unknown): string {
  return list(value).map((entry) => `${String(entry.name ?? "")} = ${String(entry.value ?? "")}`).join("\n");
}

export function parseReplacements(value: string): Array<{ field: string; pattern: string; with: string }> {
  return lines(value).map((line) => {
    const parts = line.split("|").map((part) => part.trim());
    return { field: parts[0] || "", pattern: parts[1] || "", with: parts.slice(2).join("|") };
  });
}

export function formatReplacements(value: unknown): string {
  return list(value).map((entry) => `${String(entry.field ?? "")} | ${String(entry.pattern ?? "")} | ${String(entry.with ?? "")}`).join("\n");
}

export function parseHeaders(value: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of lines(value)) {
    const [name, header] = split(line, ":");
    if (name) result[name] = header;
  }
  return result;
}

export function formatHeaders(value: unknown): string {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value as Record<string, unknown>).map(([name, header]) => `${name}: ${String(header)}`).join("\n")
    : "";
}

export function parseLocals(value: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of lines(value)) {
    const [name, template] = split(line, "=");
    if (name) result[name] = template;
  }
  return result;
}

export function formatLocals(value: unknown): string {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value as Record<string, unknown>).map(([name, template]) => `${name} = ${String(template)}`).join("\n")
    : "";
}