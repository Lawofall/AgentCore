/**
 * Turn-level error arbitrator: five independent failure pipes collapse into
 * one {@link TurnOutcome}. UI renders one primary status + one recovery action.
 *
 * Pipes: `execution.status`, per-run `run_failed`, `message.error`,
 * `finishReason`, `conversation.error`.
 *
 * Flag contract: consumers paint from these flags, not from `execution.status`
 * or leaf ifs. Failure sentences share one composer banner. See {@link TurnOutcome}.
 */

import {
  GENERIC_EMPTY_FAILURE_MESSAGE,
  LLM_RATE_LIMIT_MESSAGE,
  LLM_RATE_LIMIT_WHY,
  TURN_CANCELLED_EMPTY_MESSAGE,
  TURN_INTERRUPTED_EMPTY_MESSAGE,
  errorActionForCode,
  resolveAssistantFailureFace,
} from "@/lib/errors";
import type { ErrorAction } from "@/lib/errors";
import { withRecoveryMoment } from "@/lib/recoveryMoment";
import { assistantProjectionId } from "@/stores/conversation";
import type { Message } from "@/stores/conversation";
import type { ExecutionRuntime, ExecutionStatus } from "@/stores/execution";
import type { SSEEvent } from "@/types/events";
import {
  isRateLimitFamilyCode,
  rateLimitRetrySuppressed,
} from "@agentcore/contract-types";
import type { ProjectedTurn } from "@agentcore/protocol-conformance/projectedTurn";
import {
  type ProjectedTurnVerdict,
  projectedHasDedicatedPauseUi,
} from "@agentcore/protocol-conformance/turnVerdict";

/** Server-attested / client-derived turn conclusion.
 * Attested `paused` = CEO rate-limit continue (not a checkpoint). */
export type TurnOutcomeKind = "ok" | "partial" | "paused" | "error";

export type TurnRecoveryKind =
  | "none"
  | "send_next"
  | "wait_then_retry"
  | "configure"
  | "resume"
  | "continue";

export type TurnRecovery = {
  kind: TurnRecoveryKind;
  /** Composer hint / wait copy / configure button label. */
  label: string | null;
  href?: string;
  /** Seconds to wait when known; `null` = transient but duration unknown. */
  retryAfterSec?: number | null;
};

export type StructuredErr = {
  code?: string | null;
  message?: string | null;
  context?: {
    retry_after?: number | null;
    empty_diagnosis?: string;
    recovery_at?: string | null;
    reset_at?: string | null;
    credential_source?: "user" | "platform" | string | null;
  } | null;
} | null;

/** Where「复制排查包」hangs. The failure banner never hosts it. */
export type TurnSupportPackHost = "none" | "more";

export type TurnOutcomeInput = {
  isStreaming?: boolean;
  content?: string | null;
  reasoning?: string | null;
  processLength?: number;
  citationCount?: number;
  turnWarning?: boolean;
  finishReason?: string | null;
  messageError?: StructuredErr;
  runsError?: StructuredErr;
  usageError?: StructuredErr;
  executionStatus?: ExecutionStatus | string | null;
  conversationError?: string | null;
  conversationErrorAction?: ErrorAction | null;
  /**
   * Live pause/ask_user still waiting. Callers must pass
   * **pending only** — a resolved stub is history, not a hang.
   */
  hasDedicatedPauseOrAskUi?: boolean;
  hasPendingDecision?: boolean;
  /** Server-attested kind (`message_end.outcome` / REST). Gate pause leaves this null. */
  attestedKind?: TurnOutcomeKind | null;
  /** BYOK vs platform — `errorActionForCode` CTA split. */
  credentialSource?: string | null;
};

export type TurnOutcome = {
  kind: TurnOutcomeKind;
  message: string | null;
  code: string | null;
  recovery: TurnRecovery;
  face: { code: string; message: string } | null;
  /**
   * Failure sentence on the dismissible banner above the composer.
   * Stall, timeout, empty interrupt, rate-limit why, and configure copy
   * share that slot. Pending decisions and attested pause (why sits on
   * 「继续」) do not light it.
   */
  showComposerHint: boolean;
  /**
   * Session copy owns the same banner when this turn has no failure sentence.
   * A just-failed send still outranks it. `suppressSession={!showSessionBanner}`.
   */
  showSessionBanner: boolean;
  /**
   * Assistant utility chrome (copy / clone / cost / time).
   * True once the turn has stopped writing and there is copyable product
   * (body / reasoning / process). Named recovery does **not** hide this.
   * An empty failure has no bubble, so it has no footer.
   */
  showFooter: boolean;
  /**
   * Footer 重新生成. Only when {@link showFooter} and `recovery=none` —
   * named recovery (`configure` / `wait_then_retry` / `send_next` /
   * `continue` / `resume`) is the unique retry, including team-strip
   * turns that closed the bubble card.
   */
  showRegenerate: boolean;
  /**
   * Omit the assistant bubble: empty user-stop, an empty shell with no verdict,
   * or an empty failure whose sentence lives on the composer banner.
   */
  hideEmptyBubble: boolean;
  /**
   * Preflight `turn_warning` banner. Off for user-stop — strip / half-finished
   * body is the verdict; do not restyle Stop as a warning. Streaming may still
   * light this so the soft-gate appears before settle.
   */
  showTurnWarning: boolean;
  /**
   * 「复制排查包」host. Token `more` = the bubble-footer button (conformance
   * name kept) while that reply is still on screen (body or a team strip).
   * An empty shell has no bubble and no pack. The failure banner and the
   * status strip never host it.
   */
  supportPackHost: TurnSupportPackHost;
};

export const PARTIAL_STATUS_LABEL = "部分完成";
export const PAUSED_STATUS_LABEL = "已暂停";
export const PAUSED_CONTINUE_LABEL = "继续";

/** Attested Retry-After wait copy — recovery constraint, not a second verdict. */
export function attestedWaitHint(retryAfterSec: number): string {
  return `约 ${Math.round(retryAfterSec)} 秒后可继续`;
}

function partialCardReason(
  face: { code: string; message: string } | null,
  retryAfterSec: number | null | undefined,
): string | null {
  if (face?.code !== "LLM_RATE_LIMIT") return null;
  if (retryAfterSec != null && retryAfterSec > 0) {
    return `${LLM_RATE_LIMIT_WHY}${attestedWaitHint(retryAfterSec)}。`;
  }
  return LLM_RATE_LIMIT_WHY;
}

/** Attested CEO rate-limit pause — one verdict + POST …/continue. */
export function isAttestedPauseContinue(outcome: {
  kind: TurnOutcomeKind;
  recovery: Pick<TurnRecovery, "kind">;
}): boolean {
  return outcome.kind === "paused" && outcome.recovery.kind === "continue";
}

const WIRE_KINDS = new Set<TurnOutcomeKind>([
  "ok",
  "partial",
  "paused",
  "error",
]);

/** Accept only the server-attested enum; unknown / missing → null (local fallback). */
export function parseTurnOutcomeKind(value: unknown): TurnOutcomeKind | null {
  if (typeof value === "string" && WIRE_KINDS.has(value as TurnOutcomeKind)) {
    return value as TurnOutcomeKind;
  }
  return null;
}

/** Last `message_end.outcome` in a journal / live event list. */
export function attestedKindFromEvents(
  events: readonly { type: string; payload?: unknown }[] | null | undefined,
): TurnOutcomeKind | null {
  if (!events) return null;
  let found: TurnOutcomeKind | null = null;
  for (const e of events) {
    if (e.type !== "message_end") continue;
    const raw = (e.payload as { outcome?: unknown } | undefined)?.outcome;
    const parsed = parseTurnOutcomeKind(raw);
    if (parsed) found = parsed;
  }
  return found;
}

const TRANSIENT_CODES = new Set(["LLM_RATE_LIMIT", "LLM_TIMEOUT"]);

function retryAfterNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  return null;
}

function isCancelCode(code: string | null | undefined): boolean {
  return code === "TURN_CANCELLED";
}

function emptyShell(input: TurnOutcomeInput): boolean {
  if ((input.content ?? "").trim()) return false;
  if ((input.reasoning ?? "").trim()) return false;
  if ((input.processLength ?? 0) > 0) return false;
  if (input.turnWarning) return false;
  if ((input.citationCount ?? 0) > 0) return false;
  return true;
}

/** Pack button stays on the bubble footer only while that reply is still on screen. */
function supportPackHostFor(args: {
  input: TurnOutcomeInput;
  hideEmptyBubble: boolean;
  kind: TurnOutcomeKind;
  showComposerHint: boolean;
  showSessionBanner: boolean;
}): TurnSupportPackHost {
  const replyOnScreen = !args.hideEmptyBubble && !emptyShell(args.input);
  const owesPack =
    args.showComposerHint || args.showSessionBanner || args.kind === "partial";
  return replyOnScreen && owesPack ? "more" : "none";
}

function pauseSignal(input: TurnOutcomeInput): boolean {
  if (input.attestedKind === "paused") return true;
  if (input.finishReason === "paused") return true;
  if (input.executionStatus === "paused") return true;
  if (input.hasDedicatedPauseOrAskUi) return true;
  if (input.hasPendingDecision) return true;
  return false;
}

function isPartial(input: TurnOutcomeInput): boolean {
  return input.attestedKind === "partial";
}

function winningRetryable(
  input: TurnOutcomeInput,
  code: string | null,
): { retryable: boolean; retryAfterSec: number | null } {
  const retryAfterSec: number | null = retryAfterNumber(
    input.messageError?.context?.retry_after,
  );
  if (isRateLimitFamilyCode(code) && rateLimitRetrySuppressed(retryAfterSec)) {
    return { retryable: false, retryAfterSec };
  }
  if (code && TRANSIENT_CODES.has(code)) {
    return { retryable: true, retryAfterSec };
  }
  return { retryable: false, retryAfterSec };
}

function isUserStopTurn(
  input: TurnOutcomeInput,
  face: { code: string } | null,
): boolean {
  return isCancelCode(face?.code) || input.finishReason === "cancelled";
}

function deriveKind(
  input: TurnOutcomeInput,
  face: { code: string; message: string } | null,
): TurnOutcomeKind {
  const attested = parseTurnOutcomeKind(input.attestedKind);
  const userStopped = isUserStopTurn(input, face);
  // Attested paused can linger on the same bubble after ask→resume→Stop.
  // User-stop is not a hang — do not keep kind=paused (that path paints the
  // cancel face as a bubble warning under the team graph).
  if (attested && !(attested === "paused" && userStopped)) {
    // end_turn stamps ok even when delivery is partial (team graph completed).
    // Delivery/cutoff partial must still paint「部分完成」— attested error/paused stay.
    if (attested === "ok" && isPartial(input) && !userStopped) {
      return "partial";
    }
    return attested;
  }

  const structuredFailure =
    face != null &&
    !isCancelCode(face.code) &&
    face.code !== "TURN_INTERRUPTED";
  if (pauseSignal(input) && !structuredFailure && !userStopped) return "paused";
  // User-stop face wins over leftover productLanded.
  // Rate-limit (or any non-cancel face) on a cancelled *status* still follows
  // the winning face — do not let execution.status paint「已停止」over kind.
  // A settled `completed` must not hide a partial (quota / tests still red).
  if (isPartial(input) && !isCancelCode(face?.code)) {
    return "partial";
  }

  if (isCancelCode(face?.code)) return "ok";

  if (
    face ||
    input.executionStatus === "failed" ||
    (input.conversationError ?? "").trim()
  ) {
    return "error";
  }
  return "ok";
}

function deriveRecovery(
  input: TurnOutcomeInput,
  face: { code: string; message: string } | null,
  kind: TurnOutcomeKind,
): TurnRecovery {
  if (kind === "paused") {
    if (parseTurnOutcomeKind(input.attestedKind) === "paused") {
      const { retryAfterSec } = winningRetryable(input, face?.code ?? null);
      return {
        kind: "continue",
        label: PAUSED_CONTINUE_LABEL,
        retryAfterSec,
      };
    }
    return { kind: "resume", label: null };
  }
  if (kind === "ok") {
    return { kind: "none", label: null };
  }

  const code = face?.code ?? null;
  const configure = errorActionForCode(code ?? undefined, {
    message: face?.message,
    credentialSource:
      input.credentialSource ??
      input.messageError?.context?.credential_source ??
      null,
  });
  if (configure) {
    return {
      kind: "configure",
      label: configure.label,
      href: configure.href,
    };
  }

  const { retryable, retryAfterSec } = winningRetryable(input, code);
  if (retryable) {
    return {
      kind: "wait_then_retry",
      // Unknown duration: product copy already says 请稍后再试 — do not invent seconds.
      label: retryAfterSec == null ? LLM_RATE_LIMIT_MESSAGE : null,
      retryAfterSec,
    };
  }

  if (
    face?.code === "TURN_INTERRUPTED" ||
    (input.finishReason === "interrupted" &&
      (!face || face.code === "TURN_INTERRUPTED"))
  ) {
    return {
      kind: "send_next",
      label: TURN_INTERRUPTED_EMPTY_MESSAGE,
    };
  }

  return { kind: "none", label: null };
}

function quietFlags(): Pick<
  TurnOutcome,
  | "showComposerHint"
  | "showSessionBanner"
  | "showFooter"
  | "showRegenerate"
  | "hideEmptyBubble"
  | "showTurnWarning"
  | "supportPackHost"
> {
  return {
    showComposerHint: false,
    showSessionBanner: false,
    showFooter: false,
    showRegenerate: false,
    hideEmptyBubble: false,
    showTurnWarning: false,
    supportPackHost: "none",
  };
}

/** Visible product the two-tier copy can export — not the error-card sentence. */
function hasCopyableProduct(input: TurnOutcomeInput): boolean {
  if ((input.content ?? "").trim()) return true;
  if ((input.reasoning ?? "").trim()) return true;
  return (input.processLength ?? 0) > 0;
}

/**
 * Utility row vs regenerate. Named recovery hides regenerate only;
 * copy stays if there is something to copy.
 */
function footerFlags(args: {
  hideEmptyBubble: boolean;
  input: TurnOutcomeInput;
  recoveryKind: TurnRecoveryKind;
  errorFaceCopyable: boolean;
}): Pick<TurnOutcome, "showFooter" | "showRegenerate"> {
  const showFooter =
    !args.hideEmptyBubble &&
    (hasCopyableProduct(args.input) ||
      (args.errorFaceCopyable && args.recoveryKind === "none"));
  return {
    showFooter,
    showRegenerate: showFooter && args.recoveryKind === "none",
  };
}

function withOutcomeMoment(
  input: TurnOutcomeInput,
  text: string | null,
): string | null {
  if (!text) return null;
  return withRecoveryMoment(text, {
    recovery_at: input.messageError?.context?.recovery_at,
    reset_at: input.messageError?.context?.reset_at,
    context: input.messageError?.context,
  });
}

/**
 * Collapse the five failure pipes into one turn conclusion.
 * Callers render {@link TurnOutcome.kind} as the primary status and
 * {@link TurnOutcome.recovery} as the sole recovery action.
 */
export function arbitrateTurnOutcome(input: TurnOutcomeInput): TurnOutcome {
  if (input.isStreaming) {
    return {
      kind: "ok",
      message: null,
      code: null,
      recovery: { kind: "none", label: null },
      face: null,
      ...quietFlags(),
      // Soft-gate may arrive before message_end; Stop is not settled yet.
      showTurnWarning: Boolean(input.turnWarning),
    };
  }

  const face = resolveAssistantFailureFace({
    content: input.content,
    isStreaming: false,
    error: input.messageError,
    runsError: input.runsError,
    usageError: input.usageError,
    finishReason: input.finishReason,
    hasDedicatedPauseOrAskUi: input.hasDedicatedPauseOrAskUi,
  });

  const kind = deriveKind(input, face);
  const recovery = deriveRecovery(input, face, kind);
  const attestedContinue = isAttestedPauseContinue({ kind, recovery });

  const sessionCopy = (input.conversationError ?? "").trim();
  const decisionOwns =
    Boolean(input.hasPendingDecision) ||
    Boolean(input.hasDedicatedPauseOrAskUi);
  const composerFailure =
    !decisionOwns &&
    face != null &&
    !isCancelCode(face.code) &&
    kind === "error";
  const hideEmptyBubble =
    emptyShell(input) &&
    (isCancelCode(face?.code) ||
      (kind === "ok" && face == null) ||
      composerFailure ||
      (kind === "partial" && face?.code === "LLM_RATE_LIMIT"));

  const fr = input.finishReason ?? undefined;

  // `kind=paused` recovery / why stay frozen. Utility chrome follows
  // copyable product (not a second recovery). Attested continue keeps its
  // why on the Continue control; other pause sentences use the composer banner.
  if (kind === "paused") {
    const showComposerHint =
      !attestedContinue &&
      !decisionOwns &&
      !isCancelCode(face?.code) &&
      (recovery.kind === "send_next" || face != null);
    const showSessionBanner = Boolean(
      sessionCopy && !showComposerHint && !attestedContinue,
    );
    const { showFooter, showRegenerate } = footerFlags({
      hideEmptyBubble,
      input,
      recoveryKind: recovery.kind,
      errorFaceCopyable: false,
    });
    let message: string | null = null;
    if (attestedContinue) {
      // Why only — wait belongs on the Continue control when Retry-After is attested.
      message =
        face?.code === "LLM_RATE_LIMIT"
          ? LLM_RATE_LIMIT_WHY
          : (face?.message ?? (sessionCopy || null));
    } else if (showComposerHint) {
      message = withOutcomeMoment(input, face?.message ?? null);
    } else if (showSessionBanner) {
      message = sessionCopy;
    }
    return {
      kind,
      message,
      code: face?.code ?? null,
      recovery,
      face,
      showComposerHint,
      showSessionBanner,
      showFooter,
      showRegenerate,
      hideEmptyBubble,
      showTurnWarning: Boolean(input.turnWarning),
      supportPackHost: supportPackHostFor({
        input,
        hideEmptyBubble,
        kind,
        showComposerHint,
        showSessionBanner,
      }),
    };
  }

  // Partial + upstream 429: why hangs on the banner.
  // Do not require wait_then_retry — retryable=false still owes the same sentence.
  const composerOwnsRateLimitWhy =
    kind === "partial" && face?.code === "LLM_RATE_LIMIT";
  const showComposerHint =
    !decisionOwns &&
    (recovery.kind === "send_next" ||
      composerOwnsRateLimitWhy ||
      composerFailure);
  const showSessionBanner = Boolean(
    sessionCopy &&
      !showComposerHint &&
      !hideEmptyBubble &&
      kind !== "partial" &&
      !isCancelCode(face?.code) &&
      sessionCopy !== TURN_CANCELLED_EMPTY_MESSAGE,
  );
  // User-stop is not a warning. Follow finishReason / cancel face — not a
  // leaf `turnWarning === "已停止"` string match (copy drift would leak it back).
  const showTurnWarning =
    Boolean(input.turnWarning) &&
    !isCancelCode(face?.code) &&
    fr !== "cancelled" &&
    !hideEmptyBubble;
  const { showFooter, showRegenerate } = footerFlags({
    hideEmptyBubble,
    input,
    recoveryKind: recovery.kind,
    errorFaceCopyable: false,
  });

  const supportPackHost = supportPackHostFor({
    input,
    hideEmptyBubble,
    kind,
    showComposerHint,
    showSessionBanner,
  });

  let message: string | null = null;
  if (kind === "partial") {
    message = partialCardReason(face, recovery.retryAfterSec) ?? null;
  } else if (showComposerHint) {
    message =
      withOutcomeMoment(input, face?.message ?? null) ??
      recovery.label ??
      TURN_INTERRUPTED_EMPTY_MESSAGE;
  } else if (showSessionBanner) {
    message = withOutcomeMoment(input, sessionCopy);
  } else if (kind === "error") {
    message = GENERIC_EMPTY_FAILURE_MESSAGE;
  }

  return {
    kind,
    message,
    code: face?.code ?? null,
    recovery,
    face,
    showComposerHint,
    showSessionBanner,
    showFooter,
    showRegenerate,
    hideEmptyBubble,
    showTurnWarning,
    supportPackHost,
  };
}

export function turnOutcomeInputFromMessage(
  message: Pick<
    Message,
    | "content"
    | "reasoning"
    | "process"
    | "citations"
    | "turnWarning"
    | "isStreaming"
    | "finishReason"
    | "error"
    | "runs"
    | "usage"
    | "outcome"
  >,
  extras?: Partial<TurnOutcomeInput>,
): TurnOutcomeInput {
  const fr = message.finishReason ?? message.runs?.finishReason ?? null;
  const fromMessage = parseTurnOutcomeKind(message.outcome);
  const fromExtras = parseTurnOutcomeKind(extras?.attestedKind);
  return {
    isStreaming: message.isStreaming,
    content: message.content,
    reasoning: message.reasoning,
    processLength: message.process?.length ?? 0,
    citationCount: message.citations?.length ?? 0,
    turnWarning: Boolean(message.turnWarning),
    finishReason: fr,
    messageError: message.error ?? null,
    runsError: message.runs?.error ?? null,
    usageError: message.usage?.error ?? null,
    ...extras,
    // Message-stamped outcome wins over slot/extras — extras must not drop it.
    attestedKind: fromMessage ?? fromExtras ?? null,
    credentialSource:
      extras?.credentialSource ??
      message.error?.context?.credential_source ??
      null,
  };
}

/** Fill execution-slot pipes for a live / reloaded assistant bubble. */
export function executionPipesFromSlot(
  slot: ExecutionRuntime | null | undefined,
): Pick<TurnOutcomeInput, "executionStatus" | "attestedKind"> {
  if (!slot) {
    return {
      executionStatus: null,
      attestedKind: null,
    };
  }
  return {
    executionStatus: slot.status,
    attestedKind: parseTurnOutcomeKind(slot.attestedOutcome),
  };
}

export function turnOutcomeForAssistant(
  message: Message,
  slot: ExecutionRuntime | null | undefined,
  extras?: Partial<TurnOutcomeInput>,
): TurnOutcome {
  return arbitrateTurnOutcome(
    turnOutcomeInputFromMessage(message, {
      ...executionPipesFromSlot(slot),
      ...extras,
    }),
  );
}

export function projectionSlotKey(message: Message): string {
  return assistantProjectionId(message);
}

/** Conformance envelope — judge encoding is ``supportPackHost``. */
export function toConformanceTurnVerdict(args: {
  outcome: TurnOutcome;
}): ProjectedTurnVerdict {
  return {
    kind: args.outcome.kind,
    hideEmptyBubble: args.outcome.hideEmptyBubble,
    notice: args.outcome.message,
    supportPackHost: args.outcome.supportPackHost,
  };
}

/** Fold → desktop turnOutcome snapshot for the shared conformance sidecar. */
export function turnVerdictFromProjected(
  _events: readonly SSEEvent[],
  projected: ProjectedTurn,
): ProjectedTurnVerdict {
  const outcome = arbitrateTurnOutcome({
    content: projected.content,
    reasoning: projected.reasoning,
    processLength: projected.process.length,
    citationCount: projected.citations.length,
    turnWarning: Boolean(projected.turnWarning),
    finishReason: projected.finishReason,
    messageError: projected.error,
    attestedKind: projected.outcome,
    hasDedicatedPauseOrAskUi: projectedHasDedicatedPauseUi(projected),
    executionStatus: projected.status,
  });
  return toConformanceTurnVerdict({ outcome });
}
