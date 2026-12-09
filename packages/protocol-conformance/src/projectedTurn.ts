// ProjectedTurn — the platform-neutral, serializable normalized turn state that is
// the conformance JUDGE (前端技术与架构 §十 SSE 与协议一致性; protocol-conformance.md). Each end
// implements `fold(events[]) → ProjectedTurn` and must match the backend-projected
// golden for every vector. Internal store shapes may differ (desktop's Zustand
// `Execution` vs mobile's reducer) — only this snapshot is asserted equal.
//
// Shape mirrors the rule's `{ messages, runs(tree), status, interactions[],
// cost }`, grounded in the two proven projections it must agree with: the desktop
// `projectExecution` fold (runs/agents/progress — stores/execution.ts) and the
// backend `EventSink._accumulate_process` fold (the single-agent process timeline —
// runtime/events.py). The backend oracle (runtime/conformance/projection.py) is the
// single source that emits the golden in exactly this shape.
//
// Hand-written on purpose — generating this from the oracle is REJECTED (rationale in
// 前端技术与架构 §十 SSE 与协议一致性): the oracle returns bare dicts, so generation would first have
// to restructure the one reference implementation everything else is judged against.
//
// Wire-shaped leaves (usage/cost/process step / arguments) are carried VERBATIM from
// the SSE payloads (snake_case kept) so the fold copies them without lossy transforms;
// the structural turn state around them is camelCase.

import type {
  ContextBlockWire,
  CostBreakdown,
  ProcessStep,
  UsageBreakdown,
} from "@agentcore/contract-types";
import {
  INTERACTION_KIND_WIRE,
  USER_INTERACTION_KIND_VALUES,
} from "@agentcore/contract-types";

export type { ContextBlockWire, CostBreakdown, ProcessStep, UsageBreakdown };

/** Turn-level lifecycle, the single fold of desktop's ExecutionStatus + the chat
 * turn's own state. `running` until a gate (→ `paused`) or the terminal event:
 * message_end's finish_reason / an `error` event map to completed/failed/cancelled. */
export type TurnStatus =
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

/** Turn-level result quality, orthogonal to {@link TurnStatus} lifecycle.
 * `paused` is produced when the wire sets ``message_end.outcome=paused``
 * (CEO rate-limit continue). Gate pauses keep outcome null. */
export type TurnOutcome = "ok" | "partial" | "paused" | "error";

/** A web source consulted for the assistant message (citations event). */
export interface ProjectedCitation {
  url: string;
  title: string;
  snippet?: string;
  site?: string;
  /** Stable ledger id (`#rN`); P1 required when ledger channel is present. */
  id?: string;
  date?: string;
  /** Credibility tier (official / media / unknown / weak); optional, forward-compatible. */
  tier?: string;
  query?: string;
  deep_read?: boolean;
  registrant?: string;
  citable?: boolean;
}

/** Turn-level research evidence ledger entry (SSE `evidence_ledger` channel). */
export interface ProjectedEvidenceLedgerEntry {
  id: string;
  url?: string;
  title?: string;
  snippet?: string;
  site?: string;
  date?: string;
  tier?: string;
  query?: string;
  deep_read?: boolean;
  registrant?: string;
  citable?: boolean;
}

/** Mid-flight user interjection into a live turn (`user_interjection`).
 * Same `interjectionId` keeps latest `status`
 * (协调与经典: received → injected | failed；经典另有 queued。
 *  addressed 仅旧日记回放). */
export interface ProjectedUserInterjectionAttachment {
  name: string;
  workspacePath?: string;
  binary?: boolean;
}

export interface ProjectedUserInterjectionMention {
  agentId: string;
  role: string;
}

export interface ProjectedUserInterjection {
  interjectionId: string;
  content: string;
  status: "received" | "injected" | "addressed" | "queued" | "failed" | string;
  note: string | null;
  attachments?: ProjectedUserInterjectionAttachment[];
  agentMentions?: ProjectedUserInterjectionMention[];
}

/** Interaction lifecycle status in the projected turn (提问确认统一重构 P3). */
export type InteractionStatus = "pending" | "resolved" | "orphaned";

/**
 * Kinds that pause the turn when status=pending (gate surface).
 *
 * Derived from the spec's `pausesTurn`.
 */
export const GATE_INTERACTION_KINDS = USER_INTERACTION_KIND_VALUES.filter(
  (kind) => INTERACTION_KIND_WIRE[kind].pausesTurn,
);

/** One user-facing interaction across its lifecycle — replaces the old single-slot
 * `pendingInteraction`. Live kinds appear (`client_tool` is fulfill-channel-only, not
 * in this union); status tracks pending|resolved|orphaned so reload after settle never
 * re-renders a false pending card. Multi-approval concurrency is first-class (array, not
 * last-write-wins). */
export type ProjectedInteraction =
  | {
      kind: "approval";
      id: string;
      status: InteractionStatus;
      toolCallId: string;
      toolName: string;
      arguments: Record<string, unknown>;
    }
  | {
      kind: "ask_user";
      id: string;
      status: InteractionStatus;
      question: string;
    }
/** Turn-level structured error from the transport ``error`` SSE event (reload face
 * authority when content is empty). Null when the turn never emitted ``error``. */
export interface ProjectedTurnError {
  code: string;
  message: string;
}

export interface ProjectedTurn {
  status: TurnStatus;
  /** message_end.finish_reason (end_turn / max_rounds / degraded / unproductive /
   * error / cancelled), or null while the turn is still streaming. */
  finishReason: string | null;
  /**
   * Turn-level result quality (`message_end.outcome` or aggregated from
   * `delivery_status=partial` / `run_failed.product_landed` /
   * `tool_use_end.partial_failure`). Null while {@link status} is `running`,
   * and on a reserved pause close this wave.
   */
  outcome: TurnOutcome | null;
  /**
   * Latest SSE ``error`` payload for this turn (code + user-facing message).
   * Empty-failure face authority on live/reload when ``content`` is empty —
   * see {@link hasProjectedFailureFace}. Null when no ``error`` event fired.
   */
  error: ProjectedTurnError | null;
  /** The assistant bubble: the CEO captain's reply text + thinking (always, even in
   * a multi-agent turn where the captain speaks above the team graph). */
  content: string;
  reasoning: string;
  /** 收到的上下文 · CEO 侧 (上下文传递可视化, 通道①): the structured context the CEO captain
   * was fed at assembly time — `system` (本回合系统提示，决策②默认隐藏) / `history` / `request`
   * — from its `run_context` event. Turn-level (the bubble is the turn, not a node), so
   * this shows on EVERY turn, pure chat included. Empty until that event folds in. */
  captainContext: ContextBlockWire[];
  /** 思考·正文·工具 inline timeline (parity with EventSink.process_timeline). */
  process: ProcessStep[];
  citations: ProjectedCitation[];
  /** 回合调研台账（`evidence_ledger` 通道）：delta 累积 / entries 权威覆盖。非调研恒 `[]`。 */
  evidenceLedger: ProjectedEvidenceLedgerEntry[];
  /** 成稿实际引用的台账 id 集（P2 投影钩子；settle 旁路字段）。 */
  citedIds: string[];
  /** Full interaction inventory (live user-facing kinds × pending|resolved|orphaned).
   * Replaces the legacy single-slot `pendingInteraction` (P3 breaking). */
  interactions: ProjectedInteraction[];
  /** Turn total from message_end.cost (回合总账); null until the turn ends or when no
   * turn ran (error/not-found paths). */
  cost: CostBreakdown | null;
  /** 预检警告（`turn_warning`）：P2 DURABLE；刷新后横幅重建。null 当无。 */
  turnWarning: string | null;
  /** 裸聊写盘自动建的云文件夹（`auto_folder_created`，双模式工作区 §5.4 裸聊行）：
   * DURABLE，journal / 投影仍有；对话内不再渲染落点条。`name` 是建桌那一刻的名字。
   * null 当本回合没建。 */
  autoFolder: { folderId: string; name: string } | null;
  /** 协调中用户插话（`user_interjection`，同 interjectionId 保最新 status）。Empty when none. */
  userInterjections: ProjectedUserInterjection[];
}
