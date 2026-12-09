import type { ProcessStep } from "@agentcore/protocol-conformance";

/**
 * Admin final-state turn: the backend oracle's `projected` (conformance
 * `project_turn` output) plus the raw message body.
 *
 * `projected` is null for a turn with nothing to replay. Production `projected`
 * is a loose dict — treat every nested field as optional.
 */
export type ChatTurnInput = {
  content?: string | null;
  projected?: unknown;
  /** List-row thinking column (`ReplayMessage.reasoning_content`). */
  reasoningContent?: string | null;
};

export type NormalizedCitation = {
  url: string;
  title: string;
  snippet: string;
  site: string;
  id: string;
  tier: string;
};

export type NormalizedInteraction = {
  kind: string;
  id: string;
  status: string;
  /** `ask_user` leaf already carries this; other kinds stay "". */
  question: string;
};

export type NormalizedProjected = {
  status: string | null;
  finishReason: string | null;
  outcome: string | null;
  content: string;
  reasoning: string;
  process: ProcessStep[];
  citations: NormalizedCitation[];
  interactions: NormalizedInteraction[];
  error: { code: string; message: string } | null;
  turnWarning: string | null;
};

export type ResolvedChatTurn = {
  content: string;
  process: ProcessStep[];
  reasoning: string;
  projected: NormalizedProjected | null;
  finishReason: string | null;
  status: string | null;
  outcome: string | null;
  error: { code?: string; message?: string } | null;
  turnWarning: string | null;
  citations: NormalizedCitation[];
  interactions: NormalizedInteraction[];
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function asProcessSteps(raw: unknown): ProcessStep[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (s): s is ProcessStep =>
      Boolean(s) && typeof s === "object" && "kind" in s,
  );
}

function normalizeCitation(raw: unknown, index: number): NormalizedCitation {
  const o = asRecord(raw) ?? {};
  return {
    url: asString(o.url) ?? "",
    title: asString(o.title) ?? "",
    snippet: asString(o.snippet) ?? "",
    site: asString(o.site) ?? "",
    id: asString(o.id) ?? `#r${index + 1}`,
    tier: asString(o.tier) ?? "",
  };
}

function normalizeInteraction(raw: unknown): NormalizedInteraction | null {
  const o = asRecord(raw);
  if (!o) return null;
  const kind = asString(o.kind);
  if (!kind) return null;
  return {
    kind,
    id: asString(o.id) ?? "",
    status: asString(o.status) ?? "",
    question: asString(o.question) ?? "",
  };
}

export function stepString(step: ProcessStep, ...keys: string[]): string {
  const rec = step as unknown as Record<string, unknown>;
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

/** Resolved ask with a question, matched onto a checkpoint marker. Pending / empty → null. */
export function resolvedAskForStep(
  step: ProcessStep,
  interactions: NormalizedInteraction[],
): NormalizedInteraction | null {
  if (step.kind !== "checkpoint" && (step.kind as string) !== "ask") {
    return null;
  }
  const id = stepString(step, "checkpoint_id", "checkpointId", "id");
  if (!id) return null;
  const match =
    interactions.find(
      (item) =>
        item.id === id && (item.kind === "ask_user" || item.kind === "ask"),
    ) ?? interactions.find((item) => item.id === id);
  if (!match || match.status !== "resolved" || !match.question.trim()) {
    return null;
  }
  return match;
}

export function slottedResolvedAskIds(
  process: ProcessStep[],
  interactions: NormalizedInteraction[],
): Set<string> {
  const ids = new Set<string>();
  for (const step of process) {
    const ask = resolvedAskForStep(step, interactions);
    if (ask?.id) ids.add(ask.id);
  }
  return ids;
}

export function normalizeProjected(raw: unknown): NormalizedProjected | null {
  const o = asRecord(raw);
  if (!o) return null;
  const err = asRecord(o.error);
  return {
    status: asString(o.status),
    finishReason: asString(o.finishReason),
    outcome: asString(o.outcome),
    content: asString(o.content) ?? "",
    reasoning: asString(o.reasoning) ?? "",
    process: asProcessSteps(o.process) ?? [],
    citations: Array.isArray(o.citations)
      ? o.citations.map(normalizeCitation)
      : [],
    interactions: Array.isArray(o.interactions)
      ? o.interactions
          .map(normalizeInteraction)
          .filter((i): i is NormalizedInteraction => i !== null)
      : [],
    error: err
      ? {
          code: asString(err.code) ?? "",
          message: asString(err.message) ?? "",
        }
      : null,
    turnWarning: asString(o.turnWarning),
  };
}

export function resolveChatTurn(input: ChatTurnInput): ResolvedChatTurn {
  const projected = normalizeProjected(input.projected);
  const process = projected?.process ?? [];
  const projectedReasoning = projected?.reasoning ?? "";
  return {
    content: input.content ?? projected?.content ?? "",
    process,
    reasoning: projectedReasoning.trim()
      ? projectedReasoning
      : (input.reasoningContent?.trim() ?? ""),
    projected,
    finishReason: projected?.finishReason ?? null,
    status: projected?.status ?? null,
    outcome: projected?.outcome ?? null,
    error: projected?.error ?? null,
    turnWarning: projected?.turnWarning ?? null,
    citations: projected?.citations ?? [],
    interactions: projected?.interactions ?? [],
  };
}
