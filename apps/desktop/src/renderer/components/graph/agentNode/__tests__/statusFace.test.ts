import { describe, expect, it } from "vitest";
import { buildAgentNodePresentation } from "../presentation";
import {
  type AgentNodeData,
  buildRevisionBadge,
  failureDetailSentence,
  revisionFaceHint,
  revisionFeedbackSummary,
  revisionVersionBadge,
  statusFaceLabel,
} from "../shared";

describe("statusFaceLabel", () => {
  it("shows 排队中 for pending", () => {
    expect(statusFaceLabel("pending", null).text).toBe("排队中");
  });

  it("shows live elapsed for running workers", () => {
    const face = statusFaceLabel("running", null, 45);
    expect(face.text).toBe("执行中 · 45s");
    expect(face.tickElapsed).toBe(true);
  });

  it("formats live elapsed past a minute like completed duration", () => {
    expect(
      statusFaceLabel("running", null, 968, null, "thinking").text,
    ).toBe("思考中 · 16m 8s");
    expect(statusFaceLabel("completed", 968_000).text).toBe("已完成 · 16m 8s");
  });

  it("omits elapsed suffix before 1 second", () => {
    expect(statusFaceLabel("running", null, 0).text).toBe("执行中");
  });

  it("shows completion duration for finished runs", () => {
    expect(statusFaceLabel("completed", 45_000).text).toBe("已完成 · 45s");
    expect(statusFaceLabel("completed", null).text).toBe("已完成");
  });

  it("shows failure, cancelled, and skipped states", () => {
    // 无 error / failureKind 时 failureFaceLabel 默认「调用失败」（非笼统「失败」）
    expect(statusFaceLabel("failed", null).text).toBe("调用失败");
    expect(statusFaceLabel("cancelled", null).text).toBe("已停止");
    expect(statusFaceLabel("skipped", null).text).toBe("未执行");
  });

  it("prefers failureKind over error text for the failed face", () => {
    expect(
      statusFaceLabel(
        "failed",
        null,
        undefined,
        "LLM 流在收尾时中断",
        null,
        null,
        "model",
      ).text,
    ).toBe("模型中断");
    expect(
      statusFaceLabel(
        "failed",
        null,
        undefined,
        "timeout",
        null,
        null,
        "call",
      ).text,
    ).toBe("调用失败");
  });

  it("shows phase-specific running labels", () => {
    expect(
      statusFaceLabel("running", null, 12, null, "thinking").text,
    ).toBe("思考中 · 12s");
    expect(
      statusFaceLabel(
        "running",
        null,
        undefined,
        null,
        "waiting_children",
      ).text,
    ).toBe("等待子团队");
    expect(
      statusFaceLabel("running", null, 3, null, "winding_down").text,
    ).toBe("收尾中 · 3s");
    expect(
      statusFaceLabel("running", null, undefined, null, "tool", "read").text,
    ).toBe("Read file");
  });

  it("keeps pending queued and skipped distinct from thinking", () => {
    expect(statusFaceLabel("pending", null).text).toBe("排队中");
    expect(statusFaceLabel("skipped", null).text).toBe("未执行");
  });

});

describe("revisionVersionBadge", () => {
  it("returns 续 ×N for continuation nodes only", () => {
    expect(revisionVersionBadge(0)).toBeNull();
    expect(revisionVersionBadge(1)).toBe("续 ×1");
    expect(revisionVersionBadge(2)).toBe("续 ×2");
    expect(revisionVersionBadge(3)).toBe("续 ×3");
  });
});

describe("revisionFeedbackSummary", () => {
  it("reads body from channel=continuation", () => {
    expect(
      revisionFeedbackSummary([
        { channel: "task", body: "起草" },
        {
          channel: "continuation",
          body: "  补一段风险对冲，并收紧结论口径。  ",
        },
      ]),
    ).toBe("补一段风险对冲，并收紧结论口径。");
  });

  it("returns null when continuation block missing or empty", () => {
    expect(
      revisionFeedbackSummary([{ channel: "task", body: "起草" }]),
    ).toBeNull();
    expect(
      revisionFeedbackSummary([{ channel: "continuation", body: "   " }]),
    ).toBeNull();
    expect(revisionFeedbackSummary(undefined)).toBeNull();
  });
});

describe("buildRevisionBadge", () => {
  it("uses 续 ×N badge for a continuation", () => {
    expect(
      buildRevisionBadge({ isRevision: true, continuationIndex: 1 }),
    ).toEqual({
      label: "续 ×1",
      title: "同人接续 续 ×1",
    });
  });

  it("skips non-continuation", () => {
    expect(
      buildRevisionBadge({ isRevision: false, continuationIndex: 1 }),
    ).toBeNull();
    expect(
      buildRevisionBadge({ isRevision: true, continuationIndex: 0 }),
    ).toBeNull();
  });
});

function baseNode(extra: Partial<AgentNodeData> = {}): AgentNodeData {
  return {
    agentId: "a1",
    role: "撰写员",
    runId: "r1",
    status: "completed",
    isAnimating: false,
    task: "起草",
    outputPreview: "",
    tokenCount: 0,
    toolCount: 0,
    focused: false,
    ...extra,
  };
}

describe("buildAgentNodePresentation revision face", () => {
  it("continuation exposes 按指示 hint and 续 ×N badge", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        isRevision: true,
        continuationIndex: 1,
        revisionSummary: "补一段风险对冲",
      }),
    );
    expect(p.revisionBadge).toEqual({
      label: "续 ×1",
      title: "同人接续 续 ×1",
    });
    expect(p.revisionFaceHint).toBe("按指示：补一段风险对冲");
    expect(p.peekTags).toContain("接续 撰写员 的现场 · 续 ×1");
  });

  it("surfaces llm abort as 模型中断 on face + curated sentence in peek", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        status: "failed",
        error: "模型响应中断，已保留已生成内容，可继续。",
        failureKind: "model",
        outputPreview: "",
      }),
    );
    expect(p.statusFace.text).toBe("模型中断");
    expect(p.statusFace.cls).toContain("destructive");
    expect(p.peekActivity).toEqual({
      heading: "失败原因",
      text: failureDetailSentence("model", null),
    });
  });

  it("never leaks raw run.error into the peek", () => {
    const gateError = "ConnectError: upstream 503";
    const p = buildAgentNodePresentation(
      baseNode({
        status: "failed",
        error: gateError,
        failureKind: "call",
        outputPreview: "",
      }),
    );
    expect(p.peekActivity?.text).toBe(failureDetailSentence("call", null));
    expect(p.peekActivity?.text).not.toContain("ConnectError");
    expect(p.peekActivity?.text).not.toContain("503");
  });

  it("peek keeps the saved-files fact; node face stays the failure kind", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        status: "failed",
        error: "ConnectError: upstream 503",
        failureKind: "call",
        productLanded: true,
        outputPreview: "",
      }),
    );
    expect(p.statusFace.text).toBe("调用失败");
    expect(p.statusFace.cls).toContain("destructive");
    expect(p.peekActivity?.text).toBe(failureDetailSentence("call", true));
    expect(p.peekActivity?.text).not.toContain("ConnectError");
  });

  it("run_phase waiting/winding suppresses residual thinking preview", () => {
    const waiting = buildAgentNodePresentation(
      baseNode({
        status: "running",
        isAnimating: true,
        phase: "waiting_children",
        reasoningPreview: "还在想上一拍…",
      }),
    );
    expect(waiting.statusFace.text).toBe("等待子团队");
    expect(waiting.liveThinking).toBe("");
    expect(waiting.peekActivity).toBeNull();

    const winding = buildAgentNodePresentation(
      baseNode({
        status: "running",
        isAnimating: true,
        phase: "winding_down",
        reasoningPreview: "不该再当思考中",
      }),
    );
    expect(winding.statusFace.text).toBe("收尾中");
    expect(winding.liveThinking).toBe("");
  });

  it("composing peek: write family is label + 字, no 正在生成", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        status: "running",
        isAnimating: true,
        toolProgress: { toolName: "write", chars: 2100 },
      }),
    );
    expect(p.peekActivity).toEqual({
      heading: "Write file",
      text: "2.1k 字",
    });
  });

  it("composing peek: delegate also reports 字", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        status: "running",
        isAnimating: true,
        toolProgress: { toolName: "delegate", chars: 2100 },
      }),
    );
    expect(p.peekActivity).toEqual({
      heading: "Delegate",
      text: "2.1k 字",
    });
  });

  it("composing peek: non-write has no 字 and no verb heading", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        status: "running",
        isAnimating: true,
        toolProgress: { toolName: "web_search", chars: 1280 },
      }),
    );
    expect(p.peekActivity).toBeNull();
    expect(p.liveTool).toEqual({ toolName: "web_search", chars: 1280 });
  });
});

describe("buildAgentNodePresentation checkpoint face", () => {
  it("shows 待放行 as decision badge while pending", () => {
    const p = buildAgentNodePresentation(
      baseNode({ checkpoint: { status: "pending", decision: null } }),
    );
    expect(p.checkpointFace).toEqual(
      expect.objectContaining({ label: "待放行" }),
    );
    expect(p.visibleFaceBadges.has("checkpoint")).toBe(true);
  });

  it("shows 已放行 / 已调整 as process badges when resolved", () => {
    const released = buildAgentNodePresentation(
      baseNode({ checkpoint: { status: "resolved", decision: "continue" } }),
    );
    expect(released.checkpointFace?.label).toBe("已放行");
    expect(released.visibleFaceBadges.has("checkpoint")).toBe(true);

    const adjusted = buildAgentNodePresentation(
      baseNode({ checkpoint: { status: "resolved", decision: "adjust" } }),
    );
    expect(adjusted.checkpointFace?.label).toBe("已调整");
    expect(adjusted.visibleFaceBadges.has("checkpoint")).toBe(true);
  });

  it("keeps stop in the anomaly bucket (cancelled label)", () => {
    const p = buildAgentNodePresentation(
      baseNode({ checkpoint: { status: "resolved", decision: "stop" } }),
    );
    expect(p.checkpointFace?.label).toBe("已停止");
    expect(p.visibleFaceBadges.has("checkpoint")).toBe(true);
  });

  it("yields process badges to higher-priority decision and anomaly", () => {
    const p = buildAgentNodePresentation(
      baseNode({
        checkpoint: { status: "resolved", decision: "stop" },
        escalationPending: 1,
        isRevision: true,
        continuationIndex: 2,
      }),
    );
    expect(p.checkpointFace?.label).toBe("已停止");
    expect(p.visibleFaceBadges.has("checkpoint")).toBe(true);
    expect(p.visibleFaceBadges.has("escalation")).toBe(true);
    expect(p.visibleFaceBadges.has("revision")).toBe(false);
  });
});

describe("revisionFaceHint", () => {
  it("prefixes 按指示", () => {
    expect(revisionFaceHint("收紧结论")).toBe("按指示：收紧结论");
    expect(revisionFaceHint(null)).toBeNull();
  });
});
