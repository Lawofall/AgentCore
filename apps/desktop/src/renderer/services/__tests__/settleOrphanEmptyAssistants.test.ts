/**
 * Orphan empty-bubble settle: stop the spinner, do not invent interrupted.
 */
import { useConversationStore } from "@/stores/conversation";
import { useExecutionStore } from "@/stores/execution";
import { beforeEach, describe, expect, it } from "vitest";
import { settleOrphanEmptyAssistants } from "../turns/recovery";

const CID = "conv-orphan-empty";

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useExecutionStore.setState({ byId: {} });
});

describe("settleOrphanEmptyAssistants", () => {
  it("stops streaming on empty assistant without inventing interrupted", () => {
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
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: true,
        status: "running",
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a1");
    expect(a?.isStreaming).toBe(false);
    expect(a?.status).toBe("incomplete");
    expect(a?.finishReason).toBeUndefined();
  });

  it("does not stamp interrupted on already-settled incomplete empty", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a-incomplete",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        status: "incomplete",
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-incomplete");
    expect(a?.status).toBe("incomplete");
    expect(a?.finishReason).toBeUndefined();
  });

  it("leaves cancelled empty alone (synthetic cancelled face)", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a-cancel",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        status: "incomplete",
        finishReason: "cancelled",
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-cancel");
    expect(a?.finishReason).toBe("cancelled");
  });

  it("does not touch assistants with body", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a-body",
        role: "assistant",
        content: "partial answer",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: true,
        status: "running",
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-body");
    expect(a?.isStreaming).toBe(true);
    expect(a?.finishReason).toBeUndefined();
  });

  it("finalizes live execution to cancelled instead of clearing projection", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a-graph",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: true,
        status: "running",
      },
      CID,
    );
    const exec = useExecutionStore.getState();
    exec.setStatus("running", "a-graph");

    settleOrphanEmptyAssistants(CID);

    const rt = useExecutionStore.getState().byId["a-graph"];
    expect(rt?.status).toBe("cancelled");
  });

  it("leaves paused+running empty bubble alone (cold-load latch)", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "a-paused",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: false,
        status: "running",
        finishReason: "paused",
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-paused");
    expect(a?.status).toBe("running");
    expect(a?.finishReason).toBe("paused");
    expect(a?.isStreaming).toBe(false);
  });

  it("leaves keepMessageId streaming (composer placeholder for this send)", () => {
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
        id: "a-keep",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:00Z",
        isStreaming: true,
      },
      CID,
    );
    store.addMessage(
      {
        id: "a-old",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:00Z",
        isStreaming: true,
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID, { keepMessageId: "a-keep" });

    const msgs = useConversationStore.getState().byId[CID].messages;
    expect(msgs.find((m) => m.id === "a-keep")?.isStreaming).toBe(true);
    expect(msgs.find((m) => m.id === "a-old")?.isStreaming).toBe(false);
  });

  it("does not settle the unconfirmed tail while the conversation is still writing", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "u-opt",
        role: "user",
        content: "你好",
        createdAt: "2026-01-01T00:00:00Z",
        isStreaming: false,
      },
      CID,
    );
    store.addMessage(
      {
        id: "a-opt",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: true,
      },
      CID,
    );
    store.setGenerating(true, CID);

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-opt");
    expect(a?.isStreaming).toBe(true);
  });

  it("still settles a leftover streaming empty after a persisted user when idle", () => {
    const store = useConversationStore.getState();
    store.switchConversation(CID);
    store.addMessage(
      {
        id: "u1",
        role: "user",
        content: "q",
        createdAt: "2026-01-01T00:00:00Z",
        isStreaming: false,
        serverMessageId: "srv-u1",
      },
      CID,
    );
    store.addMessage(
      {
        id: "a-orphan",
        role: "assistant",
        content: "",
        createdAt: "2026-01-01T00:00:01Z",
        isStreaming: true,
      },
      CID,
    );

    settleOrphanEmptyAssistants(CID);

    const a = useConversationStore
      .getState()
      .byId[CID].messages.find((m) => m.id === "a-orphan");
    expect(a?.isStreaming).toBe(false);
  });
});
