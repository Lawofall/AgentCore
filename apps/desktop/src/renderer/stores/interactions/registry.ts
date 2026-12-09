/**
 * Single registration table for user-facing decision / ask interactions.
 *
 * Wire shape (required/resolved event + id field) and behavior flags come from
 * codegen (`INTERACTION_KIND_WIRE`). Kind groupings (hot / cold-resume / hot-gate)
 * and submit path are derived from those flags — do not
 * hand-copy kind names. This module adds desktop-only metadata: timeline
 * marker, SSE side-effects. Card titles live in protocol-fold-kit
 * (`INTERACTION_CARD_NAME`). Card components / cold resume renderers live
 * in `registryUi.tsx` to keep this file React-free.
 *
 * Adding a new decision card = kit card title + one row here (+ UI binding)
 * instead of parallel switches across types / store maps / SSE / fold /
 * timeline.
 */

import {
  INTERACTION_KIND_WIRE,
  type UserInteractionKind,
} from "@agentcore/contract-types";
import { INTERACTION_CARD_NAME } from "@agentcore/protocol-fold-kit";

export { INTERACTION_CARD_NAME };

export type InteractionKind = UserInteractionKind;

/**
 * Desktop transport for resolving a card. Derived from wire flags:
 * hot → "hot"; pausesTurn && !hot → "cold";
 * journalSurface leftover (not hot / not cold) → throw;
 * otherwise throw.
 */
export type InteractionSubmitPath = "cold" | "hot";

export function submitPathOf(kind: InteractionKind): InteractionSubmitPath {
  const w = INTERACTION_KIND_WIRE[kind];
  if (w.hot) return "hot";
  if (w.pausesTurn) return "cold";
  throw new Error(`no submit path for interaction kind ${kind}`);
}

/** Process-step discriminant stamped into the message lane. */
export type TimelineProcessKind = "checkpoint" | "approval";

export interface TimelineMarkerDef {
  processKind: TimelineProcessKind;
  /** Id field on the ProcessStep wire shape. */
  stepIdField: "checkpoint_id" | "approval_id";
}

export interface InteractionSseRequiredEffects {
  flushBuffers?: boolean;
}

export interface InteractionSseResolvedEffects {
  removePausedTurn?: boolean;
}

/** Which SSE handler owns the live pair. */
export type InteractionSseVia = "interaction" | "execution";

export interface InteractionKindDef {
  kind: InteractionKind;
  timeline?: TimelineMarkerDef;
  sseVia?: InteractionSseVia;
  sseRequired?: InteractionSseRequiredEffects;
  sseResolved?: InteractionSseResolvedEffects;
}

/** The registry — one row per user-facing interaction kind. */
export const INTERACTION_REGISTRY: readonly InteractionKindDef[] = [
  {
    kind: "approval",
    timeline: {
      processKind: "approval",
      stepIdField: "approval_id",
    },
    // Flush rAF-buffered CEO prose BEFORE stamping so the 痕迹 marker lands after
    // the same-round lead-in (mirrors the golden's [content, approval] order).
    sseRequired: { flushBuffers: true },
  },
  {
    kind: "ask_user",
    timeline: {
      processKind: "checkpoint",
      stepIdField: "checkpoint_id",
    },
    sseRequired: { flushBuffers: true },
    sseResolved: { removePausedTurn: true },
  },
];

/**
 * Retired live kinds still present on historical SSE / journals.
 * Consume-and-skip: no IX upsert, no timeline stamp.
 */
export const LEFTOVER_INTERACTION_SSE_TYPES: ReadonlySet<string> = new Set([
  "team_preview_required",
  "team_preview_resolved",
  "plan_review_required",
  "plan_review_resolved",
]);

export function isLeftoverInteractionSse(eventType: string): boolean {
  return LEFTOVER_INTERACTION_SSE_TYPES.has(eventType);
}

function registeredKinds(): InteractionKind[] {
  return INTERACTION_REGISTRY.map((d) => d.kind);
}

function kindsWhere(
  pred: (kind: InteractionKind) => boolean,
): InteractionKind[] {
  return registeredKinds().filter(pred);
}

/** In-process Future kinds (`hot`). */
export const HOT_INTERACTION_KINDS = kindsWhere(
  (kind) => INTERACTION_KIND_WIRE[kind].hot,
);

/** Cold-path kinds that persist to paused_turns (`pausesTurn && !hot`). */
export const COLD_RESUME_KINDS = kindsWhere((kind) => {
  const w = INTERACTION_KIND_WIRE[kind];
  return w.pausesTurn && !w.hot;
});

export type ColdResumeKind = (typeof COLD_RESUME_KINDS)[number];

/** Live turn blocked on the user (`hot && pausesTurn`). Today: approval. */
export const HOT_GATE_INTERACTION_KINDS = kindsWhere((kind) => {
  const w = INTERACTION_KIND_WIRE[kind];
  return w.hot && w.pausesTurn;
});

export type HotGateInteractionKind =
  (typeof HOT_GATE_INTERACTION_KINDS)[number];

/** Cross-turn durable card (`reconnectAnswerable && !hot && !pausesTurn`). */
export const STAGE_INTERACTION_KINDS = kindsWhere((kind) => {
  const w = INTERACTION_KIND_WIRE[kind];
  return w.reconnectAnswerable && !w.hot && !w.pausesTurn;
});

export type StageInteractionKind = (typeof STAGE_INTERACTION_KINDS)[number];

const HOT_KIND_SET = new Set<string>(HOT_INTERACTION_KINDS);
const COLD_RESUME_KIND_SET = new Set<string>(COLD_RESUME_KINDS);
const HOT_GATE_KIND_SET = new Set<string>(HOT_GATE_INTERACTION_KINDS);
const STAGE_KIND_SET = new Set<string>(STAGE_INTERACTION_KINDS);

export function isHotInteractionKind(
  kind: string,
): kind is (typeof HOT_INTERACTION_KINDS)[number] {
  return HOT_KIND_SET.has(kind);
}

export function isColdResumeKind(kind: string): kind is ColdResumeKind {
  return COLD_RESUME_KIND_SET.has(kind);
}

export function isHotGateInteractionKind(
  kind: string,
): kind is HotGateInteractionKind {
  return HOT_GATE_KIND_SET.has(kind);
}

/**
 * Title for a hot-gate chip. Known kinds read {@link INTERACTION_CARD_NAME};
 * unknown keys keep their own id (never inherit another member's title).
 */
export function hotGateKindTitle(kind: string): string {
  if (isHotGateInteractionKind(kind)) return INTERACTION_CARD_NAME[kind];
  return kind;
}

export function isStageInteractionKind(
  kind: string,
): kind is StageInteractionKind {
  return STAGE_KIND_SET.has(kind);
}

// ── Derived indexes (no parallel hand maps) ─────────────────────────────

function buildByKind(): Record<InteractionKind, InteractionKindDef> {
  const out = {} as Record<InteractionKind, InteractionKindDef>;
  for (const def of INTERACTION_REGISTRY) {
    out[def.kind] = def;
  }
  return out;
}

export const INTERACTION_BY_KIND: Record<InteractionKind, InteractionKindDef> =
  buildByKind();

export const INTERACTION_SUBMIT_PATH: Record<
  InteractionKind,
  InteractionSubmitPath
> = Object.fromEntries(
  INTERACTION_REGISTRY.map((d) => [d.kind, submitPathOf(d.kind)]),
) as Record<InteractionKind, InteractionSubmitPath>;

export const INTERACTION_ID_FIELD: Record<InteractionKind, string> =
  Object.fromEntries(
    INTERACTION_REGISTRY.map((d) => [
      d.kind,
      INTERACTION_KIND_WIRE[d.kind].idField,
    ]),
  ) as Record<InteractionKind, string>;

const REQUIRED_EVENT_TO_KIND = new Map<string, InteractionKind>();
const RESOLVED_EVENT_TO_KIND = new Map<string, InteractionKind>();
const TIMELINE_BY_PROCESS = new Map<TimelineProcessKind, InteractionKindDef>();

for (const def of INTERACTION_REGISTRY) {
  const wire = INTERACTION_KIND_WIRE[def.kind];
  REQUIRED_EVENT_TO_KIND.set(wire.requiredEvent, def.kind);
  if (wire.resolvedEvent) {
    RESOLVED_EVENT_TO_KIND.set(wire.resolvedEvent, def.kind);
  }
  if (def.timeline) {
    TIMELINE_BY_PROCESS.set(def.timeline.processKind, def);
  }
}

export function kindFromRequiredEvent(
  eventType: string,
): InteractionKind | null {
  return REQUIRED_EVENT_TO_KIND.get(eventType) ?? null;
}

export function kindFromResolvedEvent(
  eventType: string,
): InteractionKind | null {
  return RESOLVED_EVENT_TO_KIND.get(eventType) ?? null;
}

export function defFromRequiredEvent(
  eventType: string,
): InteractionKindDef | null {
  const kind = kindFromRequiredEvent(eventType);
  return kind ? INTERACTION_BY_KIND[kind] : null;
}

export function defFromResolvedEvent(
  eventType: string,
): InteractionKindDef | null {
  const kind = kindFromResolvedEvent(eventType);
  return kind ? INTERACTION_BY_KIND[kind] : null;
}

export function defFromTimelineProcess(
  processKind: TimelineProcessKind,
): InteractionKindDef | null {
  return TIMELINE_BY_PROCESS.get(processKind) ?? null;
}

export function wireFor(kind: InteractionKind) {
  return INTERACTION_KIND_WIRE[kind];
}

/** Interaction-channel SSE event types. */
export function interactionChannelEventTypes(): ReadonlySet<string> {
  const out = new Set<string>();
  for (const def of INTERACTION_REGISTRY) {
    if ((def.sseVia ?? "interaction") !== "interaction") continue;
    const wire = INTERACTION_KIND_WIRE[def.kind];
    out.add(wire.requiredEvent);
    if (wire.resolvedEvent) out.add(wire.resolvedEvent);
  }
  return out;
}
