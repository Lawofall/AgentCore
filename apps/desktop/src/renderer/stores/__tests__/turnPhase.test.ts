import { ensureStreamingAssistant } from "@/services/sse/contentBuffer";
import { dispatchSSEEvent } from "@/services/sse/dispatch";
import { stopConversation } from "@/services/stopTurn";
import {
  beginTurnPreflight,
  enterTurnStreaming,
  getRuntime,
  getTurnPhase,
  restoreWritingFromOccupancy,
  throwIfCannotOpenStream,
  useConversationStore,
} from "@/stores/conversation";
import { execRuntime, useExecutionStore } from "@/stores/execution";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/api", () => ({
  api: {
    post: vi.fn(),
  },
}));

vi.mock("@/lib/toast", () => ({
  notifyError: vi.fn(),
  notifyInfo: vi.fn(),
  notifyWarning: vi.fn(),
  notifySuccess: vi.fn(),
}));

import { api } from "@/services/api";

const CID = "conv-turn-phase";
const apiPost = vi.mocked(api.post);

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: CID, byId: {} });
  useConversationStore.getState().switchConversation(CID);
  useExecutionStore.setState({ byId: {} });
  apiPost.mockReset();
  apiPost.mockResolvedValue({ stopped: true });
});

describe("turn stop lifecycle", () => {
  it("预检期间停止 → throwIfCannotOpenStream 阻断开流", () => {
    beginTurnPreflight(CID);
    expect(getTurnPhase(CID)).toBe("preflight");

    useConversationStore.getState().stopGeneration();
    expect(getTurnPhase(CID)).toBe("stopping");
    expect(getRuntime(CID).isGenerating).toBe(false);

    expect(() => throwIfCannotOpenStream(CID)).toThrow(
      expect.objectContaining({ name: "AbortError" }),
    );
  });


  it("已 abort 的 signal → throwIfCannotOpenStream 阻断", () => {
    beginTurnPreflight(CID);
    const ac = new AbortController();
    ac.abort();
    expect(() => throwIfCannotOpenStream(CID, ac.signal)).toThrow(
      expect.objectContaining({ name: "AbortError" }),
    );
  });

  it("停止后迟到 content_delta / tool 事件被丢弃，不重建气泡、不拉回 isGenerating", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    useConversationStore.getState().createAssistantMessage(CID);
    const beforeCount = getRuntime(CID).messages.length;

    useConversationStore.getState().stopGeneration();
    expect(getTurnPhase(CID)).toBe("stopping");
    expect(getRuntime(CID).isGenerating).toBe(false);

    dispatchSSEEvent(
      {
        type: "content_delta",
        payload: { delta: "迟到正文" },
      } as never,
      { conversationId: CID, source: "server" },
    );
    dispatchSSEEvent(
      {
        type: "tool_use_start",
        payload: {
          tool_use_id: "t1",
          tool_name: "web_search",
          input: {},
        },
      } as never,
      { conversationId: CID, source: "server" },
    );
    dispatchSSEEvent(
      {
        type: "message_start",
        payload: { message_id: "m-late", trace_id: null },
      } as never,
      { conversationId: CID, source: "server" },
    );

    ensureStreamingAssistant(CID);

    expect(getRuntime(CID).isGenerating).toBe(false);
    expect(getRuntime(CID).messages.length).toBe(beforeCount);
    const last = getRuntime(CID).messages.at(-1);
    expect(last?.content ?? "").not.toContain("迟到正文");
    expect(last?.isStreaming).toBe(false);
  });


  it("message_end 正常路径推进 terminal completed", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    useConversationStore.getState().createAssistantMessage(CID);

    dispatchSSEEvent(
      {
        type: "message_end",
        payload: {
          finish_reason: "stop",
          rounds: 1,
        },
      } as never,
      { conversationId: CID, source: "server" },
    );

    expect(getTurnPhase(CID)).toBe("completed");
    expect(getRuntime(CID).isGenerating).toBe(false);
  });






  it("terminal 且无可停 execution → 不打 stop API", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    useConversationStore.getState().createAssistantMessage(CID);
    useConversationStore.getState().setTurnPhase("completed", CID);

    useConversationStore.getState().stopGeneration();
    expect(apiPost).not.toHaveBeenCalled();
    expect(getTurnPhase(CID)).toBe("completed");
  });

  it("stopping 态收到 message_end(cancelled) → terminal stopped + exec cancelled", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    const mid = useConversationStore.getState().createAssistantMessage(CID);
    if (!mid) throw new Error("expected assistant message id");
    useExecutionStore.getState().setStatus("running", mid);
    useConversationStore.getState().stopGeneration();
    expect(getTurnPhase(CID)).toBe("stopping");
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );

    dispatchSSEEvent(
      {
        type: "message_end",
        payload: {
          finish_reason: "cancelled",
          rounds: 1,
        },
      } as never,
      { conversationId: CID, source: "server" },
    );

    expect(getTurnPhase(CID)).toBe("stopped");
    expect(getRuntime(CID).isGenerating).toBe(false);
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );
  });

  it("terminal completed 后迟到 error → 不改写气泡/图/phase（D1）", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    const mid = useConversationStore.getState().createAssistantMessage(CID);
    if (!mid) throw new Error("expected assistant message id");
    useConversationStore.getState().appendToLastMessage("成功回复", CID);
    useExecutionStore.getState().setStatus("running", mid);
    // 先把图收到成功终局（message_end  alone 不会把未结算 execution 打成 completed）。
    useExecutionStore.getState().setStatus("completed", mid);

    dispatchSSEEvent(
      {
        type: "message_end",
        payload: { finish_reason: "stop", rounds: 1 },
      } as never,
      { conversationId: CID, source: "server" },
    );
    expect(getTurnPhase(CID)).toBe("completed");
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "completed",
    );

    dispatchSSEEvent(
      {
        type: "error",
        payload: { code: "LATE", message: "迟到错误" },
      } as never,
      { conversationId: CID, source: "server" },
    );

    const last = getRuntime(CID).messages.at(-1);
    expect(getTurnPhase(CID)).toBe("completed");
    expect(last?.content).toBe("成功回复");
    expect(last?.error).toBeUndefined();
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "completed",
    );
  });

  it("stopping 态收到 error 不得把已冻的图打成 failed", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    const mid = useConversationStore.getState().createAssistantMessage(CID);
    if (!mid) throw new Error("expected assistant message id");
    useConversationStore.getState().appendToLastMessage("半截", CID);
    useExecutionStore.getState().setStatus("running", mid);
    useConversationStore.getState().stopGeneration();
    expect(getTurnPhase(CID)).toBe("stopping");
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );

    dispatchSSEEvent(
      {
        type: "error",
        payload: { code: "ABORT", message: "停止收口" },
      } as never,
      { conversationId: CID, source: "server" },
    );

    const last = getRuntime(CID).messages.at(-1);
    expect(getTurnPhase(CID)).toBe("stopped");
    expect(last?.error).toBeUndefined();
    expect(last?.isStreaming).toBe(false);
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );
  });

  it("streaming 态收到 error → terminal failed + 气泡挂错 + 图 failed", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    const mid = useConversationStore.getState().createAssistantMessage(CID);
    if (!mid) throw new Error("expected assistant message id");
    useExecutionStore.getState().setStatus("running", mid);

    dispatchSSEEvent(
      {
        type: "error",
        payload: { code: "LLM", message: "上游失败" },
      } as never,
      { conversationId: CID, source: "server" },
    );

    expect(getTurnPhase(CID)).toBe("failed");
    expect(getRuntime(CID).messages.at(-1)?.error?.code).toBe("LLM");
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "failed",
    );
  });

  it("/stop 失败时保持 stopping + 冻图，错误可再点停止", async () => {
    apiPost.mockRejectedValueOnce(new Error("network down"));
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    const mid = useConversationStore.getState().createAssistantMessage(CID);
    if (!mid) throw new Error("expected assistant message id");
    useExecutionStore.getState().setStatus("running", mid);

    useConversationStore.getState().stopGeneration();
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );

    await vi.waitFor(() => {
      expect(getTurnPhase(CID)).toBe("stopping");
      expect(getRuntime(CID).error).toBe("停止请求失败，引擎可能仍在运行");
      expect(typeof getRuntime(CID).retry).toBe("function");
    });
    expect(execRuntime(useExecutionStore.getState(), mid).status).toBe(
      "cancelled",
    );
  });

  it("新回合 beginTurnPreflight 从 terminal 正确重置", () => {
    beginTurnPreflight(CID);
    enterTurnStreaming(CID);
    useConversationStore.getState().setTurnPhase("completed", CID);
    expect(getTurnPhase(CID)).toBe("completed");

    beginTurnPreflight(CID);
    expect(getTurnPhase(CID)).toBe("preflight");
    enterTurnStreaming(CID);
    expect(getTurnPhase(CID)).toBe("streaming");
  });

  it("本机还在写：failed 也可直接拨回 streaming", () => {
    useConversationStore.getState().setTurnPhase("failed", CID);
    useConversationStore.getState().setGenerating(false, CID);
    enterTurnStreaming(CID);
    expect(getTurnPhase(CID)).toBe("failed");

    restoreWritingFromOccupancy(CID);
    expect(getTurnPhase(CID)).toBe("streaming");
    expect(getRuntime(CID).isGenerating).toBe(true);
  });
});

describe("stopConversation", () => {
  it("成功时返回 stopped 标志且不再吞错", async () => {
    apiPost.mockResolvedValueOnce({ stopped: true });
    await expect(stopConversation(CID)).resolves.toBe(true);
    expect(apiPost).toHaveBeenCalledWith(`/v1/conversations/${CID}/stop`);
  });

  it("失败时向上抛出", async () => {
    apiPost.mockRejectedValueOnce(new Error("boom"));
    await expect(stopConversation(CID)).rejects.toThrow("boom");
  });
});

// Sidecar vs cloud routing: see services/__tests__/stopTurn.test.ts
