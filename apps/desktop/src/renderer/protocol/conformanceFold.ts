// Desktop's fold → ProjectedTurn snapshot adapter for the cross-platform protocol
// 巡检 (前端技术与架构 §十 SSE 与协议一致性; protocol-conformance.md). The conformance test asserts
// this == the backend-exported golden. Production fold is desktop-only.
//
// AUTHENTICITY: the process timeline (思考·正文·工具) reuses production-sourced
// helpers (`@/lib/foldMessageLane` + `processTimeline`, shared with
// stores/conversation.ts) so live / reload / golden stay aligned.
//
// ProjectedTurn (+ its sub-shapes) is imported from the shared
// @agentcore/protocol-conformance package — one judge type for both ends; the
// committed golden JSON is the real contract checked.

import { assertNever } from "@/lib/assertNever";
import {
  type MessageLaneState,
  foldCitations,
  foldContentDelta,
  foldContentReset,
  foldInteractionTimelineMarker,
  foldReasoningDelta,
  foldToolUseEnd,
  foldToolUseStart,
  foldUserInterjectionMarker,
} from "@/lib/foldMessageLane";
import { type UserInterjection, userInterjectionFromPayload } from "@/stores/execution";
import {
  defFromRequiredEvent,
  isLeftoverInteractionSse,
  wireFor,
} from "@/stores/interactions";
import type {
  AutoFolderCreatedPayload,
  CitationsPayload,
  ContentDeltaPayload,
  ContentResetPayload,
  ContextBlockWire,
  EvidenceLedgerPayload,
  MessageEndPayload,
  ReasoningDeltaPayload,
  RunContextPayload,
  SSEEvent,
  ToolUseEndPayload,
  ToolUseStartPayload,
  TurnEvidenceLedgerEntry,
  TurnWarningPayload,
} from "@/types/events";
import { SSE_EVENT_TYPE_VALUES } from "@agentcore/contract-types";
import type {
  CostBreakdown,
  ProjectedCitation,
  ProjectedEvidenceLedgerEntry,
  ProjectedTurn,
  TurnStatus,
} from "@agentcore/protocol-conformance/projectedTurn";
import {
  FINISH_TO_STATUS,
  resolveTurnOutcome,
} from "@agentcore/protocol-fold-kit";
import { foldInteractions, hasGatePending } from "./foldInteractions";

export type { ProjectedTurn };

/** Registry-driven message-lane marker fold for `*_required`. */
function foldLaneFromInteractionEvent(
  lane: MessageLaneState,
  eventType: string,
  payload: Record<string, unknown>,
): MessageLaneState {
  if (isLeftoverInteractionSse(eventType)) return lane;
  const def = defFromRequiredEvent(eventType);
  if (!def?.timeline) return lane;
  const id = payload[wireFor(def.kind).idField];
  if (typeof id !== "string" || !id) return lane;
  return foldInteractionTimelineMarker(lane, def.timeline, id);
}

/** Desktop's fold → ProjectedTurn (the conformance snapshot). */
export function foldToProjectedTurn(events: SSEEvent[]): ProjectedTurn {
  let messageLane: MessageLaneState = {
    content: "",
    reasoning: "",
    process: [],
    citations: [],
  };
  let evidenceLedger: ProjectedEvidenceLedgerEntry[] = [];
  let citedIds: string[] = [];
  let finishReason: string | null = null;
  let explicitOutcome: string | null = null;
  let cost: CostBreakdown | null = null;
  // 跨回合流 vs 同回合 resume：仅 message_id 变化时清空气泡正文（见 message_start）。
  let lastMessageId: string | null = null;
  let turnWarning: string | null = null;
  let autoFolder: ProjectedTurn["autoFolder"] = null;
  const userInterjections: UserInterjection[] = [];
  const userInterjectionIndex = new Map<string, number>();
  let sawError = false;
  let turnError: { code: string; message: string } | null = null;
  // 收到的上下文（上下文传递可视化）: the structured blocks the agent was fed,
  // routed turn-level (the bubble above the timeline, not a node).
  let captainContext: ContextBlockWire[] = [];

  const liveEventTypes = new Set<string>(SSE_EVENT_TYPE_VALUES);

  for (const ev of events) {
    if (!liveEventTypes.has(ev.type as string)) {
      continue;
    }
    switch (ev.type) {
      // `replace`（attach 增量重放的帧级替换）：带标记的帧携带的是末尾那个尚未闭合的
      // 文本块的全文，换块而非追加——与生产 fold 同一实现（`foldContentDelta`）。
      case "content_delta": {
        const p = ev.payload as ContentDeltaPayload;
        messageLane = foldContentDelta(messageLane, p.delta, p.replace);
        break;
      }
      case "content_reset":
        messageLane = foldContentReset(
          messageLane,
          (ev.payload as ContentResetPayload).reason,
        );
        break;
      case "reasoning_delta": {
        const p = ev.payload as ReasoningDeltaPayload;
        messageLane = foldReasoningDelta(messageLane, p.delta, p.replace);
        break;
      }
      case "tool_use_start":
        messageLane = foldToolUseStart(
          messageLane,
          ev.payload as ToolUseStartPayload,
        );
        break;
      case "tool_use_end":
        messageLane = foldToolUseEnd(
          messageLane,
          ev.payload as ToolUseEndPayload,
        );
        break;
      case "citations":
        messageLane = foldCitations(
          messageLane,
          (ev.payload as CitationsPayload).citations ?? [],
        );
        break;
      case "evidence_ledger": {
        const p = ev.payload as EvidenceLedgerPayload;
        if (Array.isArray(p.entries)) {
          evidenceLedger = p.entries as ProjectedEvidenceLedgerEntry[];
        } else if (p.delta?.length) {
          evidenceLedger = mergeTurnLedger(
            evidenceLedger,
            p.delta as TurnEvidenceLedgerEntry[],
          );
        }
        if (Array.isArray(p.cited_ids)) {
          citedIds = p.cited_ids.map(String);
        }
        break;
      }
      case "run_context": {
        // 收到的上下文：主 Agent 开口时发一次，之后每次续读还会追加，
        // 所以 ACCUMULATE（`message_start` 会清空重建，重放幂等）。
        const p = ev.payload as RunContextPayload;
        captainContext = [...captainContext, ...p.blocks];
        break;
      }
      case "approval_required":
      case "checkpoint_required": {
        messageLane = foldLaneFromInteractionEvent(
          messageLane,
          ev.type,
          (ev.payload ?? {}) as Record<string, unknown>,
        );
        break;
      }
      case "approval_resolved":
      case "checkpoint_resolved":
        break;
      case "error": {
        sawError = true;
        const p = ev.payload as { code?: string; message?: string };
        turnError = {
          code: (p.code ?? "").trim() || "LLM_ERROR",
          message: (p.message ?? "").trim(),
        };
        break;
      }
      case "message_end": {
        const p = ev.payload as MessageEndPayload;
        finishReason = p.finish_reason;
        cost = p.cost ?? null;
        const raw = p.outcome;
        if (
          raw === "ok" ||
          raw === "partial" ||
          raw === "paused" ||
          raw === "error"
        ) {
          explicitOutcome = raw;
        }
        break;
      }
      case "message_start": {
        // 跨回合流：message_id 变化 = 新助手气泡 → 清空正文/过程时间线。
        // 同 message_id = 挂起恢复重开同一气泡 → 保留已累积正文（pause→resume）。
        const mid = String(
          (ev.payload as { message_id?: string }).message_id || "",
        );
        if (lastMessageId === null || (mid && mid !== lastMessageId)) {
          messageLane = {
            ...messageLane,
            content: "",
            reasoning: "",
            process: [],
          };
          finishReason = null;
          explicitOutcome = null;
          cost = null;
          turnError = null;
        }
        if (mid) lastMessageId = mid;
        break;
      }
      case "turn_warning": {
        turnWarning = (ev.payload as TurnWarningPayload).message;
        break;
      }
      case "auto_folder_created": {
        const p = ev.payload as AutoFolderCreatedPayload;
        autoFolder = { folderId: p.folder_id, name: p.name };
        break;
      }
      case "user_interjection": {
        const leaf = userInterjectionFromPayload(ev.payload);
        if (leaf) {
          // 零宽 positional marker：同 id 首次出现钉到 process；后续 status 只改旁路。
          messageLane = foldUserInterjectionMarker(
            messageLane,
            leaf.interjectionId,
          );
          const idx = userInterjectionIndex.get(leaf.interjectionId);
          if (idx === undefined) {
            userInterjectionIndex.set(
              leaf.interjectionId,
              userInterjections.length,
            );
            userInterjections.push(leaf);
          } else {
            userInterjections[idx] = leaf;
          }
        }
        break;
      }
      // Not part of the normalized judge state beyond interactions[] fold (no-op) —
      // enumerated so assertNever stays exhaustive against @agentcore/contract-types.
      case "turn_saved":
      case "title_generated":
      case "external_mount_required":
      case "host_op_required":
      case "mcp_op_required":
      case "tool_progress":
      case "tool_use_progress":
      case "window_prompt":
      case "workspace_lock_wait":
      case "desk_provision_wait":
      case "turn_queued":
      case "turn_queue_started":
      case "turn_queue_cancelled":
      case "resume_deferred":
      case "resume_settled":
      case "browser_live_frame":
      case "browser_live_status":
      case "interaction_orphaned":
      case "workspace_op_required":
        break;
      default:
        if (isLeftoverInteractionSse(ev.type)) break;
        assertNever(ev.type);
    }
  }

  const interactions = foldInteractions(events);
  let status: TurnStatus;
  if (finishReason != null) {
    status = FINISH_TO_STATUS[finishReason] ?? "completed";
  } else if (sawError) {
    status = "failed";
  } else if (hasGatePending(interactions)) {
    status = "paused";
  } else {
    status = "running";
  }

  return {
    status,
    finishReason,
    outcome: resolveTurnOutcome({
      events,
      finishReason,
      hasError: sawError,
      explicit: explicitOutcome,
      running: status === "running",
    }),
    error: turnError,
    content: messageLane.content,
    reasoning: messageLane.reasoning,
    captainContext,
    process: messageLane.process,
    citations: messageLane.citations as ProjectedCitation[],
    evidenceLedger,
    citedIds,
    interactions,
    cost,
    turnWarning,
    autoFolder,
    userInterjections,
  };
}

/** Merge turn-ledger delta by id (append-order; later write wins). */
function mergeTurnLedger(
  existing: ProjectedEvidenceLedgerEntry[],
  delta: TurnEvidenceLedgerEntry[],
): ProjectedEvidenceLedgerEntry[] {
  if (delta.length === 0) return existing;
  const order: string[] = [];
  const byId = new Map<string, ProjectedEvidenceLedgerEntry>();
  for (const e of existing) {
    if (!byId.has(e.id)) order.push(e.id);
    byId.set(e.id, e);
  }
  for (const e of delta) {
    if (!byId.has(e.id)) order.push(e.id);
    byId.set(e.id, e as ProjectedEvidenceLedgerEntry);
  }
  return order
    .map((id) => byId.get(id))
    .filter((e): e is ProjectedEvidenceLedgerEntry => e !== undefined);
}
