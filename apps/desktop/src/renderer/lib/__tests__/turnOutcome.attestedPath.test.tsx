// @vitest-environment jsdom
/**
 * Production path: `message_end.outcome` must reach the product arbitrator
 * (`attestedKind`) via live SSE, REST hydrate, and journal reload — not only
 * the pure `arbitrateTurnOutcome({ attestedKind })` helper.
 *
 * Discriminator: local bits would paint `error` (empty + finish_reason=error,
 * no delivery.partial, no productLanded). Server attests `partial` → UI kind
 * must be partial.
 */
import { turnOutcomeForAssistant } from "@/lib/turnOutcome";
import { type BackendMessage, toMessage } from "@/services/messages";
import { handleMessageStreamEvent } from "@/services/sse/handlers/messageStream";
import {
  getRuntime,
  getTurnPhase,
  useConversationStore,
} from "@/stores/conversation";
import { execRuntime, useExecutionStore } from "@/stores/execution";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CID = "conv-attested-outcome";
const MID = "msg-attested-outcome";

function row(
  over: Partial<BackendMessage> & Pick<BackendMessage, "id" | "role">,
): BackendMessage {
  return {
    conversation_id: CID,
    content: "",
    reasoning_content: null,
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useExecutionStore.setState({ byId: {} });
  const conv = useConversationStore.getState();
  conv.switchConversation(CID);
});

afterEach(() => {
  cleanup();
});

describe("attested outcome production path", () => {
  it("live message_end stamps store + arbitrator (local bits would be error)", () => {
    const conv = useConversationStore.getState();
    conv.addMessage({
      id: "u1",
      role: "user",
      content: "go",
      createdAt: "",
      isStreaming: false,
    });
    conv.createAssistantMessage(CID);
    conv.setServerMessageIdOnLastMessage(MID, CID);
    useExecutionStore.getState().setStatus("running", MID);

    handleMessageStreamEvent(
      {
        type: "message_end",
        timestamp: "2026-01-01T00:00:00Z",
        payload: { finish_reason: "error", outcome: "partial" },
      },
      { conversationId: CID, source: "server" },
    );

    const msg = getRuntime(CID).messages.at(-1);
    expect(msg?.outcome).toBe("partial");
    expect(useExecutionStore.getState().byId[MID]?.attestedOutcome).toBe(
      "partial",
    );

    const slot = execRuntime(useExecutionStore.getState(), MID);
    if (!msg) throw new Error("expected last message");
    const outcome = turnOutcomeForAssistant(msg, slot);
    expect(outcome.kind).toBe("partial");
    expect(outcome.kind).not.toBe("error");
  });

  it("REST toMessage hydrates outcome onto the product arbitrator", () => {
    const msg = toMessage(
      row({
        id: MID,
        role: "assistant",
        content: "",
        outcome: "partial",
        runs: { events: [], finish_reason: "error" },
      }),
    );
    expect(msg.outcome).toBe("partial");
    expect(turnOutcomeForAssistant(msg, null).kind).toBe("partial");
  });

  it("journal message_end.outcome hydrates the slot when REST omits it", () => {
    const msg = toMessage(
      row({
        id: `${MID}-journal`,
        role: "assistant",
        content: "",
        outcome: null,
        runs: {
          finish_reason: "error",
          events: [
            {
              type: "message_end",
              timestamp: "2026-01-01T00:00:00Z",
              payload: { finish_reason: "error", outcome: "partial" },
            },
          ],
        },
      }),
    );
    expect(msg.outcome).toBe("partial");
    expect(turnOutcomeForAssistant(msg, null).kind).toBe("partial");
  });

  it("live message_end outcome=paused stamps continue, not error", () => {
    const conv = useConversationStore.getState();
    conv.addMessage({
      id: "u1",
      role: "user",
      content: "go",
      createdAt: "",
      isStreaming: false,
    });
    conv.createAssistantMessage(CID);
    conv.setServerMessageIdOnLastMessage(MID, CID);
    useExecutionStore.getState().setStatus("running", MID);

    handleMessageStreamEvent(
      {
        type: "error",
        timestamp: "2026-01-01T00:00:00Z",
        payload: {
          code: "LLM_RATE_LIMIT",
          message: "上游限流，暂时无法继续本回合。请约 4 秒后再试。",
        },
      },
      { conversationId: CID, source: "server" },
    );
    expect(useExecutionStore.getState().byId[MID]?.status).toBe("failed");

    handleMessageStreamEvent(
      {
        type: "message_end",
        timestamp: "2026-01-01T00:00:01Z",
        payload: { finish_reason: "paused", outcome: "paused" },
      },
      { conversationId: CID, source: "server" },
    );

    const msg = getRuntime(CID).messages.at(-1);
    expect(msg?.outcome).toBe("paused");
    expect(useExecutionStore.getState().byId[MID]?.attestedOutcome).toBe(
      "paused",
    );
    expect(useExecutionStore.getState().byId[MID]?.status).toBe("paused");
    expect(getTurnPhase(CID)).toBe("completed");

    const slot = execRuntime(useExecutionStore.getState(), MID);
    if (!msg) throw new Error("expected last message");
    const outcome = turnOutcomeForAssistant(msg, slot);
    expect(outcome.kind).toBe("paused");
    expect(outcome.recovery.kind).toBe("continue");
    expect(outcome.showComposerHint).toBe(false);
  });

  it("journal reload restores attested paused onto the slot", () => {
    useExecutionStore.getState().hydrateFromJournal(MID, {
      finishReason: "paused",
      events: [
        {
          type: "message_end",
          timestamp: "2026-01-01T00:00:03Z",
          payload: { finish_reason: "paused", outcome: "paused" },
        },
      ],
    });

    expect(execRuntime(useExecutionStore.getState(), MID).attestedOutcome).toBe(
      "paused",
    );
    expect(execRuntime(useExecutionStore.getState(), MID).status).toBe("paused");
  });
});
