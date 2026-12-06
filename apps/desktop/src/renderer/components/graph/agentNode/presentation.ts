import {
  composingWriteChars,
  toolPhaseText,
} from "@/components/chat/message-bubble/constants";
import {
  formatCompact,
  formatDuration,
  stripDurationFaceSuffix,
} from "@/lib/format";
import { agentColorVar, agentGlyph } from "@/lib/agentIdentity";
import { toolLabel } from "@/stores/execution";
import { visibleFaceBadgeKeys } from "./faceBudget";
import {
  type AgentNodeData,
  type AgentNodePresentation,
  PRESENCE_STYLES,
  STATUS_STYLES,
  buildRevisionBadge,
  checkpointBadge,
  escalationKindLabel,
  failureDetailSentence,
  revisedBadge,
  revisionFaceHint,
  statusFaceLabel,
} from "./shared";

export function buildAgentNodePresentation(
  d: AgentNodeData,
): AgentNodePresentation {
  const style = STATUS_STYLES[d.status] ?? STATUS_STYLES.pending;
  const presence = PRESENCE_STYLES[d.status] ?? PRESENCE_STYLES.pending;
  const artifacts = d.artifacts ?? [];
  const isRunning = d.status === "running";
  const phase = isRunning ? (d.phase ?? null) : null;
  // waiting_children / winding_down must not fall through to residual reasoning
  // as「思考中」— phase is the activity source of truth while running.
  const suppressThinkingPreview =
    phase === "waiting_children" || phase === "winding_down";
  const liveTool = isRunning ? (d.toolProgress ?? null) : null;
  const liveToolExec =
    isRunning && !liveTool ? (d.toolExecutionLive ?? null) : null;
  const livePreview =
    isRunning && !liveTool && !liveToolExec ? d.outputPreview : "";
  const liveThinking =
    isRunning &&
    !liveTool &&
    !liveToolExec &&
    !livePreview &&
    !suppressThinkingPreview
      ? (d.reasoningPreview ?? "")
      : "";
  const cardWidth = 210;
  const enterDelay = Math.min((d.enterIndex ?? 0) * 35, 280);

  const modelText = d.model ?? "—";
  const tokenText =
    d.realTokens && d.realTokens > 0
      ? formatCompact(d.realTokens)
      : d.tokenCount > 0
        ? `≈${formatCompact(d.tokenCount)}`
        : "—";
  const durationText = d.durationMs ? formatDuration(d.durationMs) : null;
  const statusFace = statusFaceLabel(
    d.status,
    d.durationMs,
    undefined,
    d.error,
    phase,
    d.phaseTool,
    d.failureKind,
  );
  const revisionBadge = buildRevisionBadge({
    isRevision: d.isRevision,
    continuationIndex: d.continuationIndex,
  });
  const faceHint = d.isRevision ? revisionFaceHint(d.revisionSummary) : null;

  const ariaLabel = `${d.role}，${stripDurationFaceSuffix(statusFace.text)}，模型 ${modelText}，Token ${tokenText}${
    d.costText ? `，成本 ${d.costText}` : ""
  }${durationText ? `，用时 ${durationText}` : ""}${
    d.toolCount > 0 ? `，工具 ${d.toolCount} 次` : ""
  }${artifacts.length > 0 ? `，产物 ${artifacts.length} 个` : ""}${
    d.revised ? `，${revisedBadge(d.revised).label}` : ""
  }${d.replacesRunId ? "，接手" : ""}${
    revisionBadge ? `，接续 ${revisionBadge.label}` : ""
  }${d.checkpoint ? `，检查点${checkpointBadge(d.checkpoint).label}` : ""}${
    (d.escalationPending ?? 0) > 0
      ? `，${d.escalationPending} 项待你拍板${d.escalationKind && d.escalationKind !== "wait" ? `（${escalationKindLabel(d.escalationKind)}）` : ""}`
      : (d.escalationRaised ?? 0) > 0
        ? `，上报 ${d.escalationRaised} 条${d.escalationKind && d.escalationKind !== "wait" ? `（${escalationKindLabel(d.escalationKind)}）` : ""}`
        : ""
  }`;

  const writeChars = liveTool
    ? composingWriteChars(liveTool.toolName, liveTool.chars)
    : null;
  const peekActivity = liveTool
    ? writeChars
      ? { heading: toolLabel(liveTool.toolName), text: writeChars }
      : null
    : liveToolExec
      ? {
          heading: toolPhaseText(liveToolExec.phase) ?? "Working",
          text: toolLabel(liveToolExec.toolName),
        }
      : livePreview
        ? { heading: "输出中", text: livePreview }
        : liveThinking
          ? { heading: "思考中", text: liveThinking, italic: true }
          : d.status === "failed" && d.error
            ? {
                heading: "失败原因",
                // d.error is engine/infra text (str(exception), 合同失败原文) — same
                // curation as FailureStrip, never the raw string.
                text: failureDetailSentence(d.failureKind, d.productLanded),
              }
            : d.outputPreview
              ? { heading: "产出预览", text: d.outputPreview }
              : null;

  const identity = {
    color: agentColorVar(d.role),
    glyph: agentGlyph(d.role),
    showRoleTitle: Boolean(d.role.trim()),
  };

  const peekTags: string[] = [];
  if (d.isSubtask) peekTags.push("子任务");
  if (revisionBadge) {
    peekTags.push(`接续 ${d.role} 的现场 · ${revisionBadge.label}`);
  }
  if (d.revised) peekTags.push(revisedBadge(d.revised).label);
  if (d.replacesRunId) peekTags.push("接手");
  if (d.checkpoint) peekTags.push(checkpointBadge(d.checkpoint).label);
  if ((d.escalationPending ?? 0) > 0) {
    const kindTag =
      d.escalationKind && d.escalationKind !== "wait"
        ? escalationKindLabel(d.escalationKind)
        : null;
    peekTags.push(
      `待你拍板${(d.escalationPending ?? 0) > 1 ? ` ${d.escalationPending}` : ""}${kindTag ? ` · ${kindTag}` : ""}`,
    );
  } else if ((d.escalationRaised ?? 0) > 0) {
    const kindTag =
      d.escalationKind && d.escalationKind !== "wait"
        ? escalationKindLabel(d.escalationKind)
        : null;
    peekTags.push(
      `上报${(d.escalationRaised ?? 0) > 1 ? ` ${d.escalationRaised}` : ""}${kindTag ? ` · ${kindTag}` : ""}`,
    );
  }

  // pending / stop / resolved(放行|调整) 均走 face；文案由 checkpointBadge 归一。
  const checkpointFace = d.checkpoint ? checkpointBadge(d.checkpoint) : null;

  // face 徽标预算（决策 3）：功能徽标同屏 ≤2，优先级 待拍板 > 异常 > 过程性。
  // 状态行不计预算。
  const visibleFaceBadges = visibleFaceBadgeKeys({
    escalationPending: d.escalationPending ?? 0,
    escalationRaised: d.escalationRaised ?? 0,
    escalationKind: d.escalationKind,
    checkpointPending:
      checkpointFace != null && d.checkpoint?.status === "pending",
    checkpointStopped:
      checkpointFace != null && d.checkpoint?.decision === "stop",
    checkpointReleased:
      checkpointFace != null &&
      d.checkpoint?.status === "resolved" &&
      d.checkpoint?.decision !== "stop",
    revision: revisionBadge != null,
    handoff: d.replacesRunId != null,
  });

  return {
    style,
    presence,
    artifacts,
    liveTool,
    liveToolExec,
    livePreview,
    liveThinking,
    highlighted: d.focused,
    cardWidth,
    enterDelay,
    modelText,
    tokenText,
    durationText,
    ariaLabel,
    peekActivity,
    peekTags,
    identity,
    checkpointFace,
    statusFace,
    revisionBadge,
    revisionFaceHint: faceHint,
    handoffFace: d.replacesRunId ? "接手" : null,
    visibleFaceBadges,
  };
}
