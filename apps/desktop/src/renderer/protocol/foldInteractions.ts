import {
  INTERACTION_KIND_WIRE,
  type UserInteractionKind,
} from "@agentcore/contract-types";
/**
 * ProjectedTurn.interactions[] fold (提问确认统一重构 P3).
 * Mirrors apps/server/.../pending_interactions.fold_interactions + project_interaction_leaf.
 * Desktop-local copy — do not import from mobile (cross-platform-frontend.md).
 */
import type {
  InteractionStatus,
  ProjectedInteraction,
} from "@agentcore/protocol-conformance/projectedTurn";
import { GATE_INTERACTION_KINDS } from "@agentcore/protocol-conformance/projectedTurn";

type Wire = Record<string, unknown>;

interface Open {
  leaf: ProjectedInteraction;
  order: number;
}

function keyOf(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function asRecord(v: unknown): Wire {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Wire) : {};
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function upsert(
  map: Map<string, Open>,
  order: { n: number },
  leaf: ProjectedInteraction,
): void {
  const k = keyOf(leaf.kind, leaf.id);
  const prev = map.get(k);
  if (
    prev &&
    (prev.leaf.status === "resolved" || prev.leaf.status === "orphaned")
  ) {
    return;
  }
  if (!prev) {
    map.set(k, { leaf, order: order.n++ });
  } else {
    prev.leaf = leaf;
  }
}

function isHotUserKind(kind: string): boolean {
  if (!(kind in INTERACTION_KIND_WIRE)) return false;
  return INTERACTION_KIND_WIRE[kind as UserInteractionKind].hot;
}

function orphanHotOnTerminal(map: Map<string, Open>, finish: string): void {
  if (finish === "paused") return;
  for (const open of map.values()) {
    if (open.leaf.status !== "pending") continue;
    if (!isHotUserKind(open.leaf.kind)) continue;
    open.leaf = { ...open.leaf, status: "orphaned" };
  }
}

function settle(
  map: Map<string, Open>,
  kind: ProjectedInteraction["kind"],
  id: string,
  status: Extract<InteractionStatus, "resolved" | "orphaned">,
): void {
  const prev = map.get(keyOf(kind, id));
  if (!prev || prev.leaf.status !== "pending") return;
  prev.leaf = { ...prev.leaf, status };
}

/** Fold SSE events → interactions[] (insertion order of required). */
export function foldInteractions(
  events: Array<{ type: string; payload: unknown }>,
): ProjectedInteraction[] {
  const map = new Map<string, Open>();
  const order = { n: 0 };

  for (const ev of events) {
    const p = asRecord(ev.payload);
    switch (ev.type) {
      case "approval_required": {
        const id = str(p.approval_id);
        if (!id) break;
        upsert(map, order, {
          kind: "approval",
          id,
          status: "pending",
          toolCallId: str(p.tool_call_id),
          toolName: str(p.tool_name),
          arguments: asRecord(p.arguments),
        });
        break;
      }
      case "approval_resolved": {
        const id = str(p.approval_id);
        if (id) settle(map, "approval", id, "resolved");
        break;
      }
      case "escalation_required": {
        if (p.awaiting === "ceo") break;
        const id = str(p.escalation_id);
        if (!id) break;
        const leaf: ProjectedInteraction = {
          kind: "escalation",
          id,
          status: "pending",
          runId: str(p.run_id),
          agentId: str(p.agent_id),
          question: str(p.question),
          assumption: str(p.assumption),
        };
        if (p.awaiting === "user" || p.awaiting === "ceo") {
          leaf.awaiting = p.awaiting;
        }
        upsert(map, order, leaf);
        break;
      }
      case "escalation_resolved": {
        const id = str(p.escalation_id);
        if (id) settle(map, "escalation", id, "resolved");
        break;
      }
      case "checkpoint_required": {
        const id = str(p.checkpoint_id);
        if (!id) break;
        upsert(map, order, {
          kind: "ask_user",
          id,
          status: "pending",
          question: str(p.question),
        });
        break;
      }
      case "checkpoint_resolved": {
        const id = str(p.checkpoint_id);
        if (id) settle(map, "ask_user", id, "resolved");
        break;
      }
      case "plan_review_required":
      case "plan_review_resolved":
        break;
      case "interaction_orphaned": {
        const id = str(p.interaction_id);
        const kind = str(p.kind);
        if (!(kind in INTERACTION_KIND_WIRE)) break;
        if (id && kind)
          settle(map, kind as ProjectedInteraction["kind"], id, "orphaned");
        break;
      }
      case "turn_end":
      case "message_end": {
        orphanHotOnTerminal(map, str(p.finish_reason));
        break;
      }
      default:
        break;
    }
  }

  return [...map.values()].sort((a, b) => a.order - b.order).map((o) => o.leaf);
}

export function hasGatePending(interactions: ProjectedInteraction[]): boolean {
  const gates = new Set<string>(GATE_INTERACTION_KINDS);
  return interactions.some((i) => i.status === "pending" && gates.has(i.kind));
}
