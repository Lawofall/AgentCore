// @vitest-environment jsdom
/**
 * 增量段重放不得把同一批工具再追加一遍：同一 `tool_call_id` 只留一个 tool 步，
 * 思考隔开的三连工具也不会被折成一个 tool-group。
 *
 * 截图同款事件串走真实 dispatch / foldAttachSegment。
 */
import { groupToolRuns } from "@/lib/processTimeline";
import { flushPendingContent } from "@/services/sse/contentBuffer";
import { dispatchSSEEvent } from "@/services/sse/dispatch";
import { foldAttachSegment } from "@/services/streamConversation";
import { getRuntime, useConversationStore } from "@/stores/conversation";
import {
  beginTurnPreflight,
  enterTurnStreaming,
} from "@/stores/conversation/turnPhaseActions";
import { useExecutionStore } from "@/stores/execution";
import type { ProcessStep, SSEEvent } from "@/types/events";
import { beforeEach, describe, expect, it } from "vitest";

const CID = "conv-tool-dedupe";
const MID = "srv-court-turn";

function ev(type: string, payload: Record<string, unknown>): SSEEvent {
  return { type, timestamp: "t", payload } as SSEEvent;
}

/** 截图上半场：思考交织的三连工具。 */
function liveLeadIn(): SSEEvent[] {
  return [
    ev("message_start", { message_id: MID, conversation_id: CID }),
    ev("reasoning_delta", { delta: "想 1" }),
    ev("tool_use_start", {
      tool_call_id: "c1",
      tool_name: "consult",
      arguments: { name: "staffing" },
    }),
    ev("tool_use_end", {
      tool_call_id: "c1",
      tool_name: "consult",
      result: "ok",
      status: "success",
    }),
    ev("reasoning_delta", { delta: "想 2" }),
    ev("tool_use_start", {
      tool_call_id: "c2",
      tool_name: "list_folders",
      arguments: {},
    }),
    ev("tool_use_end", {
      tool_call_id: "c2",
      tool_name: "list_folders",
      result: "ok",
      status: "success",
    }),
    ev("reasoning_delta", { delta: "想 3" }),
    ev("tool_use_start", {
      tool_call_id: "c3",
      tool_name: "write",
      arguments: { path: "docs/00-创作基准.md" },
    }),
    ev("tool_use_end", {
      tool_call_id: "c3",
      tool_name: "write",
      result: "ok",
      status: "success",
    }),
    ev("content_delta", { delta: "写完了。" }),
  ];
}

/** 增量段：同一批 start 再送一遍。 */
function replayedStarts(): SSEEvent[] {
  return [
    ev("message_start", { message_id: MID, conversation_id: CID }),
    ev("reasoning_delta", { delta: "想 1" }),
    ev("tool_use_start", {
      tool_call_id: "c1",
      tool_name: "consult",
      arguments: { name: "staffing" },
    }),
    ev("tool_use_start", {
      tool_call_id: "c2",
      tool_name: "list_folders",
      arguments: {},
    }),
    ev("tool_use_start", {
      tool_call_id: "c3",
      tool_name: "write",
      arguments: { path: "docs/00-创作基准.md" },
    }),
  ];
}

function foldEvents(events: SSEEvent[]): void {
  for (const e of events) {
    dispatchSSEEvent(e, { conversationId: CID, source: "server" });
  }
  flushPendingContent(CID);
}

function processOf(): ProcessStep[] {
  return (
    getRuntime(CID)
      .messages.filter((m) => m.role === "assistant")
      .at(-1)?.process ?? []
  );
}

function toolNames(process: ProcessStep[]): string[] {
  return process
    .filter((s): s is Extract<ProcessStep, { kind: "tool" }> => s.kind === "tool")
    .map((s) => s.tool_name);
}

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useExecutionStore.setState({ byId: {} });
  const conv = useConversationStore.getState();
  conv.switchConversation(CID);
  conv.addMessage({
    id: "u1",
    role: "user",
    content: "设计法庭迷局",
    createdAt: "",
    isStreaming: false,
  });
  beginTurnPreflight(CID);
  enterTurnStreaming(CID);
});

describe("attachReplay · 工具步不重复", () => {
  it("直播只折一次：三件工具按序入线，思考隔开不成 tool-group", () => {
    foldEvents(liveLeadIn());
    const process = processOf();
    expect(toolNames(process)).toEqual(["consult", "list_folders", "write"]);
    expect(groupToolRuns(process).some((n) => n.kind === "tool-group")).toBe(
      false,
    );
  });

  it("增量段（无 full_replay）再送同一批 start：同 id 不追加", () => {
    foldEvents(liveLeadIn());
    foldAttachSegment(CID, replayedStarts());
    const process = processOf();
    expect(toolNames(process)).toEqual(["consult", "list_folders", "write"]);
    expect(process.filter((s) => s.kind === "tool")).toHaveLength(3);
    expect(groupToolRuns(process).some((n) => n.kind === "tool-group")).toBe(
      false,
    );
  });

  it("GET 已水合出过程线 + 增量段从思考游标重发 start → 仍只有三件", () => {
    useConversationStore.getState().addMessage({
      id: MID,
      role: "assistant",
      content: "",
      createdAt: "",
      serverMessageId: MID,
      isStreaming: true,
      status: "running",
      process: [
        { kind: "reasoning", text: "想 1" },
        {
          kind: "tool",
          id: "c1",
          tool_name: "consult",
          arguments: { name: "staffing" },
          result: "ok",
          status: "success",
        },
        { kind: "reasoning", text: "想 2" },
        {
          kind: "tool",
          id: "c2",
          tool_name: "list_folders",
          arguments: {},
          result: "ok",
          status: "success",
        },
        { kind: "reasoning", text: "想 3" },
        {
          kind: "tool",
          id: "c3",
          tool_name: "write",
          arguments: { path: "docs/00-创作基准.md" },
          result: "ok",
          status: "success",
        },
      ],
    });
    foldAttachSegment(CID, replayedStarts());
    const process = processOf();
    expect(toolNames(process)).toEqual(["consult", "list_folders", "write"]);
    expect(groupToolRuns(process).some((n) => n.kind === "tool-group")).toBe(
      false,
    );
  });
});
