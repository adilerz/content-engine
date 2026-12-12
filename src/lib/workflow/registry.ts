import type { NodeHandler } from "@/lib/workflow/types";
import { BUILTIN_HANDLERS } from "@/lib/workflow/nodes";

const handlers = new Map<string, NodeHandler>(BUILTIN_HANDLERS.map((handler) => [handler.kind, handler] as [string, NodeHandler]));

export function registerNode(handler: NodeHandler): void {
  handlers.set(handler.kind, handler);
}

export function getHandler(kind: string): NodeHandler | undefined {
  return handlers.get(kind);
}

export function describeNodes() {
  return [...handlers.values()].map((handler) => ({
    kind: handler.kind,
    branching: Boolean(handler.branching),
    requires: handler.requires,
    provides: handler.provides,
    defaultTimeoutSeconds: handler.defaultTimeoutSeconds
  }));
}