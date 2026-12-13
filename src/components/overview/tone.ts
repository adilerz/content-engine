import type { Tone } from "@/components/ui";
import type { HealthStatus } from "@/lib/graph-types";

export const TONE: Record<HealthStatus, Tone> = {
  ok: "ok",
  error: "err",
  warn: "warn",
  incomplete: "warn",
  unknown: "neutral"
};
