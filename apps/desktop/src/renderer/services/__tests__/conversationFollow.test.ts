/**
 * @vitest-environment jsdom
 *
 * 对话级订阅（云对话多端同权 B2 · 验收 4）。
 *
 * 覆盖三条硬边界：空闲不转圈、另一端开跑能自动出现 + 跟播、与本端自有连接互斥
 * （同一回合绝不折两次；本端占用时静音不断连）。
 */
import * as logMod from "@/lib/log";
import {
  clearActiveSidecarTurn,
  getLastSidecarTarget,
  resetSidecarRoutingForTests,
  setActiveSidecarTurn,
} from "@/services/sidecarRouting";
import { getRuntime, useConversationStore } from "@/stores/conversation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dispatchMod from "../sse/dispatch";
import { clearLastEventId, peekLastEventId } from "../streamConversation";
import {
  followedConversationIds,
  stopAllConversationFollows,
  syncConversationFollow,
} from "../turns/conversationFollow";
import { runHydrateAttachSettle } from "../turns/hydrateAttachSettle";
import * as sidecarAttach from "../turns/sidecarAttach";
import {
  beginLocalConversationStream,
  hasLocalConversationStream,
  resetStreamOwnershipForTests,
} from "../turns/streamOwnership";

const { loadLatestWindow } = vi.hoisted(() => ({
  loadLatestWindow: vi.fn(async () => true),
}));

vi.mock("@/services/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/messages")>()),
  loadLatestWindow,
}));

const CID = "conv-follow";

/** A pushable SSE body so a test can drive frame-by-frame timing. */
function sseStream(): {
  response: Response;
  push: (chunk: string) => void;
  close: () => void;
} {
  const encoder = new TextEncoder();
  let push!: (chunk: string) => void;
  let close!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (chunk) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* already closed */
        }
      };
      close = () => {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
    },
  });
  return {
    response: new Response(body, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    }),
    push,
    close,
  };
}

function frame(type: string, payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ type, timestamp: "t", payload })}\n\n`;
}

async function tick(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

/** 跟播开/关打点（让位路径要成对；没建连不得凭空多一条 closed）。 */
function followLifecycle(logs: { mock: { calls: unknown[][] } }): Array<{
  event: string;
  reason?: string;
}> {
  const out: Array<{ event: string; reason?: string }> = [];
  for (const call of logs.mock.calls) {
    const event = call[1];
    if (event === "conversation.follow_open") {
      out.push({ event: "conversation.follow_open" });
    } else if (event === "conversation.follow_closed") {
      const fields = call[2] as { reason?: string } | undefined;
      out.push({ event: "conversation.follow_closed", reason: fields?.reason });
    } else if (event === "conversation.follow_muted") {
      const fields = call[2] as { reason?: string } | undefined;
      out.push({ event: "conversation.follow_muted", reason: fields?.reason });
    } else if (event === "conversation.follow_unmuted") {
      const fields = call[2] as { reason?: string } | undefined;
      out.push({
        event: "conversation.follow_unmuted",
        reason: fields?.reason,
      });
    }
  }
  return out;
}

let dispatched: string[] = [];

beforeEach(() => {
  dispatched = [];
  loadLatestWindow.mockClear();
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useConversationStore.getState().switchConversation(CID);
  vi.spyOn(dispatchMod, "dispatchSSEEvent").mockImplementation((event) => {
    dispatched.push(event.type);
  });
  vi.spyOn(dispatchMod, "flushPendingContent").mockImplementation(() => {});
});

afterEach(() => {
  stopAllConversationFollows();
  resetStreamOwnershipForTests();
  resetSidecarRoutingForTests();
  clearLastEventId(CID);
  Reflect.deleteProperty(window, "sidecarApi");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useConversationStore.setState({ currentConversationId: null, byId: {} });
});

describe("syncConversationFollow (对话级订阅)", () => {
  it("订阅对话而非回合：带 follow=true，空闲只收心跳且不写任何回合态", async () => {
    const { response, push, close } = sseStream();
    const fetchMock = vi.fn((..._args: unknown[]) => Promise.resolve(response));
    vi.stubGlobal("fetch", fetchMock);

    syncConversationFollow(CID);
    await tick();

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      `/v1/conversations/${CID}/stream?follow=true`,
    );

    push(": ping\n\n");
    push(": ping\n\n");
    await tick();

    // 「对话确实空闲」不得变成永远转圈的空气泡。
    expect(getRuntime(CID).messages).toHaveLength(0);
    expect(getRuntime(CID).isGenerating).toBe(false);
    expect(getRuntime(CID).abort).toBeNull();
    expect(dispatched).toEqual([]);
    close();
  });

  it("follow 收到 204 停订，不把空 body 当传输失败空转", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    syncConversationFollow(CID);
    await tick();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(followedConversationIds()).toEqual([]);
  });

  it("边界注释前断流：未折段丢弃，不推游标", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();

    push(frame("message_start", { message_id: "srv-1", full_replay: true }));
    push(frame("content_delta", { delta: "你" }));
    await tick();
    expect(dispatched).toEqual([]);

    close();
    await tick();
    expect(dispatched).toEqual([]);
    expect(peekLastEventId(CID)).toBeUndefined();
  });

  it("另一端开跑：先拉齐消息窗（SSE 不带用户提问），再整段折一次并跟播", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();

    // 空闲连接的首个边界：没有可折的 catch-up 段，别白拉一次窗口。
    push(": attach-caught-up\n\n");
    await tick();
    expect(loadLatestWindow).not.toHaveBeenCalled();

    // 段首标记只说「清」，说不出用户提问是什么——那条只在 REST 里，补窗仍得先做。
    push(frame("message_start", { message_id: "srv-1", full_replay: true }));
    push(frame("content_delta", { delta: "你" }));
    await tick();

    expect(loadLatestWindow).toHaveBeenCalledTimes(1);
    expect(loadLatestWindow).toHaveBeenCalledWith(CID, { softRefresh: true });

    push(frame("content_delta", { delta: "好" }));
    push(frame("message_end", { finish_reason: "end_turn" }));
    await tick();

    // 每帧恰好折一次，且顺序不因回补窗口而错位。
    expect(dispatched).toEqual([
      "message_start",
      "content_delta",
      "content_delta",
      "message_end",
    ]);
    close();
  });

  it("气泡还在但 isGenerating 已被 recovery 收尾：段首标记照样原位重置", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    // 回合流 rejoin 二次失败后的现场：recovery 收尾了气泡（isGenerating 落回 false），
    // 但半截正文还留在屏幕上——服务端整段重放这个回合时，本端必须先把它清掉。
    const conv = useConversationStore.getState();
    conv.addMessage({
      id: "u0",
      role: "user",
      content: "问题",
      createdAt: "",
      isStreaming: false,
    });
    conv.addMessage({
      id: "a0",
      serverMessageId: "srv-1",
      role: "assistant",
      content: "你",
      createdAt: "",
      isStreaming: false,
    });
    expect(getRuntime(CID).isGenerating).toBe(false);

    syncConversationFollow(CID);
    await tick();

    push(frame("message_start", { message_id: "srv-1", full_replay: true }));
    push(frame("content_delta", { delta: "你" }));
    push(frame("content_delta", { delta: "好" }));
    push(": attach-caught-up\n\n");
    await tick();

    // 本地已有这一轮的上下文（提问 + 气泡都在）→ 不必回补消息窗。
    expect(loadLatestWindow).not.toHaveBeenCalled();
    // 半截正文原位清空，气泡 id 保持，不会叠成两份、也不会换泡重挂 Markdown。
    const msgs = getRuntime(CID).messages;
    expect(msgs.map((m) => m.id)).toHaveLength(2);
    expect(msgs[0].id).toBe("u0");
    expect(msgs[1].id).toBe("a0");
    expect(msgs[1].content).toBe("");
    expect(dispatched).toEqual([
      "message_start",
      "content_delta",
      "content_delta",
    ]);
    close();
  });

  it("段首带标记就重置重折：不看屏幕上末条气泡是谁的", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    // 末条是尚未盖上服务端 id 的占位泡——按「末条气泡的身份」去猜，这一段就会被判成
    // 另一端的新回合而追加成两份。清不清由服务端的段首标记说了算，与它无关。
    const conv = useConversationStore.getState();
    conv.addMessage({
      id: "u0",
      role: "user",
      content: "问题",
      createdAt: "",
      isStreaming: false,
    });
    conv.addMessage({
      id: "a0",
      serverMessageId: "srv-1",
      role: "assistant",
      content: "你",
      createdAt: "",
      isStreaming: false,
    });
    conv.addMessage({
      id: "a1",
      role: "assistant",
      content: "",
      createdAt: "",
      isStreaming: true,
    });

    syncConversationFollow(CID);
    await tick();

    push(frame("message_start", { message_id: "srv-1", full_replay: true }));
    push(frame("content_delta", { delta: "你好" }));
    push(": attach-caught-up\n\n");
    await tick();

    expect(loadLatestWindow).not.toHaveBeenCalled();
    const ids = getRuntime(CID).messages.map((m) => m.id);
    expect(ids[0]).toBe("u0");
    expect(ids).toHaveLength(2);
    expect(ids).toContain("a0");
    expect(ids).not.toContain("a1");
    expect(dispatched).toEqual(["message_start", "content_delta"]);
    close();
  });

  it("退避重连不对账：不再用整窗写入去补断线期间已收口的回合", async () => {
    const first = sseStream();
    const second = sseStream();
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(call++ === 0 ? first.response : second.response),
      ),
    );
    vi.spyOn(Math, "random").mockReturnValue(0); // 退避固定 1s，不抖动

    syncConversationFollow(CID);
    await tick();
    first.push(": attach-caught-up\n\n");
    await tick();
    expect(loadLatestWindow).not.toHaveBeenCalled();

    first.close(); // 断线 → 退避重连
    await new Promise((r) => setTimeout(r, 1200));
    await tick();
    second.push(": attach-caught-up\n\n");
    await tick();

    expect(loadLatestWindow).not.toHaveBeenCalled();
    second.close();
  });

  it("本端自有连接期间不连；释放后自动连回", async () => {
    const { response, close } = sseStream();
    const fetchMock = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal("fetch", fetchMock);
    const logs = vi.spyOn(logMod, "logEvent");

    const release = beginLocalConversationStream(CID);
    syncConversationFollow(CID);
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
    // 从来没建连：静音不得凭空打 follow_muted / follow_closed。
    expect(followLifecycle(logs)).toEqual([]);

    release();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(followLifecycle(logs)).toEqual([
      { event: "conversation.follow_open" },
    ]);
    close();
  });

  it("本端开回合流时立刻静音：静音后到达的帧一律不折（同一回合不双折）", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );
    const logs = vi.spyOn(logMod, "logEvent");

    syncConversationFollow(CID);
    await tick();
    push(": attach-caught-up\n\n");
    await tick();
    expect(followLifecycle(logs)).toEqual([
      { event: "conversation.follow_open" },
    ]);

    // 本端 POST 回合流开张（sendTurn / midFlight 都走这道闸）。
    beginLocalConversationStream(CID);
    expect(followLifecycle(logs)).toEqual([
      { event: "conversation.follow_open" },
      {
        event: "conversation.follow_muted",
        reason: "local_stream_handoff",
      },
    ]);
    // 静音不断连：闲下来还是这一条。
    expect(followedConversationIds()).toEqual([CID]);
    push(frame("message_start", { message_id: "srv-2" }));
    push(frame("content_delta", { delta: "x" }));
    await tick();

    expect(dispatched).toEqual([]);
    expect(loadLatestWindow).not.toHaveBeenCalled();
    close();
  });

  it("切到别的会话：空闲订阅立刻关，且只留一条订阅", async () => {
    const streams = [sseStream(), sseStream()];
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(streams[call++]?.response ?? streams[0].response),
      ),
    );

    syncConversationFollow(CID);
    await tick();
    expect(followedConversationIds()).toEqual([CID]);

    syncConversationFollow("conv-other");
    await tick();
    expect(followedConversationIds()).toEqual(["conv-other"]);

    for (const s of streams) s.close();
  });

  it("hydrate 让位本机引擎不冒充 switched_away", async () => {
    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );
    const logs = vi.spyOn(logMod, "logEvent");

    syncConversationFollow(CID);
    await tick();
    expect(followedConversationIds()).toEqual([CID]);

    syncConversationFollow(null, "local_sidecar");
    expect(followedConversationIds()).toEqual([]);
    expect(logs).toHaveBeenCalledWith(
      "info",
      "conversation.follow_closed",
      expect.objectContaining({
        conversation_id: CID,
        reason: "local_sidecar",
      }),
    );
    expect(logs).not.toHaveBeenCalledWith(
      "info",
      "conversation.follow_closed",
      expect.objectContaining({ reason: "switched_away" }),
    );
    close();
  });

  it("本机还在写时跟播关掉不灭灯", async () => {
    useConversationStore.getState().setGenerating(true, CID);
    setActiveSidecarTurn(CID, "root-1", "");
    clearActiveSidecarTurn(CID);
    Object.defineProperty(window, "sidecarApi", {
      configurable: true,
      writable: true,
      value: { occupancy: vi.fn(async () => ({ occupied: true })) },
    });

    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();
    syncConversationFollow(null, "unsynced");
    await tick();

    expect(getRuntime(CID).isGenerating).toBe(true);
    expect(getLastSidecarTarget(CID)).not.toBeNull();
    close();
  });

  it("本机已闲时跟播关掉灭灯（lastSidecarTarget 仍在）", async () => {
    useConversationStore.getState().setGenerating(true, CID);
    setActiveSidecarTurn(CID, "root-1", "");
    clearActiveSidecarTurn(CID);
    Object.defineProperty(window, "sidecarApi", {
      configurable: true,
      writable: true,
      value: { occupancy: vi.fn(async () => ({ occupied: false })) },
    });

    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();
    syncConversationFollow(null, "unsynced");
    await vi.waitFor(() => expect(getRuntime(CID).isGenerating).toBe(false));
    expect(getLastSidecarTarget(CID)).not.toBeNull();
    close();
  });

  it("occupancy 问不清时跟播关掉不灭灯", async () => {
    useConversationStore.getState().setGenerating(true, CID);
    setActiveSidecarTurn(CID, "root-1", "");
    clearActiveSidecarTurn(CID);
    Object.defineProperty(window, "sidecarApi", {
      configurable: true,
      writable: true,
      value: {
        occupancy: vi.fn(async () => {
          throw new Error("ipc down");
        }),
      },
    });

    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();
    syncConversationFollow(null, "unsynced");
    await tick();

    expect(getRuntime(CID).isGenerating).toBe(true);
    close();
  });

  it("切会话只开当前会话这一条，不额外拉别处的账", async () => {
    const fetchMock = vi.fn((..._args: unknown[]) =>
      Promise.resolve(sseStream().response),
    );
    vi.stubGlobal("fetch", fetchMock);

    // 别处会话里发生的事（队列、挂起卡被另一端处理掉）走设备长连接推过来，
    // 不是这条订阅的活——它只负责当前会话的回合跟播。
    syncConversationFollow(CID);
    await tick();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(CID);
    expect(followedConversationIds()).toEqual([CID]);
  });

  it("切走立刻停：follow-only 的 isGenerating 落下，本端泵不杀", async () => {
    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    syncConversationFollow(CID);
    await tick();
    useConversationStore.getState().setGenerating(true, CID);

    syncConversationFollow(null);
    await tick();
    expect(followedConversationIds()).toEqual([]);
    expect(getRuntime(CID).isGenerating).toBe(false);
    close();
  });

  it("切走不 abort 本端连接闸：本地流仍在则 isGenerating 保留", async () => {
    const { response, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    const release = beginLocalConversationStream(CID);
    useConversationStore.getState().setGenerating(true, CID);
    syncConversationFollow(CID);
    await tick();

    syncConversationFollow(null);
    await tick();
    expect(followedConversationIds()).toEqual([]);
    expect(getRuntime(CID).isGenerating).toBe(true);
    release();
    close();
  });

  it("游标在 fold 后才推进；丢未折段与让位不清游标", async () => {
    const { response, push, close } = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(response)),
    );

    const framed = (
      type: string,
      payload: Record<string, unknown>,
      sseId: string,
    ): string =>
      `id: ${sseId}\ndata: ${JSON.stringify({ type, timestamp: "t", payload })}\n\n`;

    syncConversationFollow(CID);
    await tick();

    push(
      framed("message_start", { message_id: "srv-1", full_replay: true }, "10"),
    );
    push(framed("content_delta", { delta: "你" }, "11"));
    await tick();
    // 还在 catch-up 缓冲，未折 → 游标不动。
    expect(peekLastEventId(CID)).toBeUndefined();

    syncConversationFollow(null);
    await tick();
    expect(peekLastEventId(CID)).toBeUndefined();
    close();

    const live = sseStream();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(live.response)),
    );
    syncConversationFollow(CID);
    await tick();
    live.push(
      framed("message_start", { message_id: "srv-2", full_replay: true }, "20"),
    );
    live.push(framed("content_delta", { delta: "好" }, "21"));
    live.push(": attach-caught-up\n\n");
    await tick();
    expect(peekLastEventId(CID)).toBe("21");

    beginLocalConversationStream(CID);
    live.push(framed("content_delta", { delta: "丢" }, "22"));
    await tick();
    expect(peekLastEventId(CID)).toBe("21");
    live.close();
  });

  it("本机回合流结束后 follow 同一条连接接着收，不重连", async () => {
    const { response, close } = sseStream();
    const fetchMock = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal("fetch", fetchMock);
    const logs = vi.spyOn(logMod, "logEvent");

    syncConversationFollow(CID);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const release = beginLocalConversationStream(CID);
    expect(followLifecycle(logs)).toEqual([
      { event: "conversation.follow_open" },
      {
        event: "conversation.follow_muted",
        reason: "local_stream_handoff",
      },
    ]);
    expect(followedConversationIds()).toEqual([CID]);

    release();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(followedConversationIds()).toEqual([CID]);
    expect(followLifecycle(logs)).toEqual([
      { event: "conversation.follow_open" },
      {
        event: "conversation.follow_muted",
        reason: "local_stream_handoff",
      },
      {
        event: "conversation.follow_unmuted",
        reason: "local_stream_handoff",
      },
    ]);
    close();
  });

  it("静音窗口内同一回合不双折：hydrate sidecarLive 到 attach 占闸前 full_replay 不进 follow", async () => {
    const { response, push, close } = sseStream();
    const fetchMock = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal("fetch", fetchMock);

    const attachSpy = vi
      .spyOn(sidecarAttach, "attachSidecarTurn")
      .mockImplementation(async () => {
        expect(hasLocalConversationStream(CID)).toBe(true);
        push(
          frame("message_start", { message_id: "srv-1", full_replay: true }),
        );
        push(frame("content_delta", { delta: "叠" }));
        push(frame("message_end", { finish_reason: "end_turn" }));
        await tick();
        expect(dispatched).toEqual([]);
        return true;
      });

    syncConversationFollow(CID);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    push(": attach-caught-up\n\n");
    await tick();

    await runHydrateAttachSettle(CID, {
      sidecarLive: true,
      cloudLive: false,
      cloudKnown: true,
      pausedCount: 0,
      unsynced: [],
    });

    expect(attachSpy).toHaveBeenCalledTimes(1);
    expect(dispatched).toEqual([]);
    expect(hasLocalConversationStream(CID)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(followedConversationIds()).toEqual([CID]);
    close();
  });
});
