/**
 * projectPausedRuns: fill assistant.runs from local pause-frame display_runs.
 */
import {
  assistantProjectionId,
  getRuntime,
  useConversationStore,
} from "@/stores/conversation";
import { useExecutionStore } from "@/stores/execution";
import { beforeEach, describe, expect, it } from "vitest";
import { projectPausedRuns } from "../turns/projectPausedRuns";

const CID = "conv-paused-runs";

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useExecutionStore.setState({ byId: {} });
});

describe("projectPausedRuns", () => {
  it("hydrates journal + finishReason when message.runs is empty", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "u1",
        role: "user",
        content: "q",
        createdAt: "2026-01-01T00:00:00Z",
        isStreaming: false,
      },
      CID,
    );
    store.addMessage(
      {
        id: "a1",
        role: "assistant",
        content: "摸底已齐",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        serverMessageId: "a1",
        finishReason: "paused",
      },
      CID,
    );

    projectPausedRuns(CID, {
      a1: {
        events: [
          {
            type: "run_plan",
            payload: {
              execution_id: "exec-1",
              plan_type: "multi_agent",
              task_summary: "摸底",
              agents: [{ id: "agent-1", role: "代码排查员" }],
            },
            timestamp: "t0",
          },
          {
            type: "run_started",
            payload: { run_id: "w1" },
            timestamp: "t1",
          },
        ],
        finish_reason: "paused",

      },
    });

    const msg = getRuntime(CID).messages.find((m) => m.id === "a1");
    expect(msg?.runs?.events?.length).toBeGreaterThan(0);
    expect(msg?.finishReason).toBe("paused");
    expect(useExecutionStore.getState().byId.a1?.status).toBe("paused");
  });

  it("lands the journal on assistantProjectionId when client id ≠ serverMessageId", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    const clientId = "client-bubble-uuid";
    const serverId = "server-turn-msg";
    store.addMessage(
      {
        id: clientId,
        role: "assistant",
        content: "摸底已齐",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        serverMessageId: serverId,
        finishReason: "paused",
      },
      CID,
    );

    projectPausedRuns(CID, {
      [serverId]: {
        events: [
          {
            type: "run_plan",
            payload: {
              execution_id: "exec-proj",
              plan_type: "multi_agent",
              task_summary: "摸底",
              agents: [{ id: "agent-1", role: "代码排查员" }],
            },
            timestamp: "t0",
          },
          {
            type: "run_started",
            payload: { run_id: "w1" },
            timestamp: "t1",
          },
        ],
        finish_reason: "paused",

      },
    });

    const msg = getRuntime(CID).messages.find((m) => m.id === clientId);
    expect(msg).toBeTruthy();
    if (!msg) throw new Error("expected projected message");
    expect(assistantProjectionId(msg)).toBe(serverId);
    expect(msg.runs?.events?.length).toBeGreaterThan(0);

    const byId = useExecutionStore.getState().byId;
    // Projection key (SSE) — not the client bubble id.
    expect(byId[serverId]?.status).toBe("paused");
    expect(byId[clientId]).toBeUndefined();
  });

  it("does not shrink an already-richer journal", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a1",
        role: "assistant",
        content: "x",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        serverMessageId: "a1",
        runs: {
          events: [
            {
              type: "run_context",
              payload: { blocks: [] },
              timestamp: "t0",
            },
            {
              type: "tool_use_start",
              payload: { tool_call_id: "t1", tool_name: "read", input: {} },
              timestamp: "t1",
            },
            {
              type: "tool_use_end",
              payload: { tool_call_id: "t1", tool_name: "read", status: "success" },
              timestamp: "t2",
            },
          ],
          finishReason: "paused",
        },
      },
      CID,
    );

    projectPausedRuns(CID, {
      a1: {
        events: [
          {
            type: "run_plan",
            payload: { execution_id: "exec-thin" },
            timestamp: "t0",
          },
        ],
        finish_reason: "paused",
      },
    });

    const msg = getRuntime(CID).messages.find((m) => m.id === "a1");
    expect(msg?.runs?.events?.length).toBe(3);
  });
});
