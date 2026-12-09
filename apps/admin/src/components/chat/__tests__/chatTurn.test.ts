import { resolveChatTurn } from "@/components/chat/chatTurn";
import { describe, expect, it } from "vitest";

describe("resolveChatTurn", () => {
  it("reads the timeline from projected.process", () => {
    const turn = resolveChatTurn({
      content: "x",
      projected: {
        status: "completed",
        process: [{ kind: "reasoning", text: "完整思考" }],
      },
    });
    expect(turn.process).toEqual([{ kind: "reasoning", text: "完整思考" }]);
  });

  it("keeps the timeline empty when projected is null", () => {
    const turn = resolveChatTurn({ content: "x", projected: null });
    expect(turn.process).toEqual([]);
    expect(turn.projected).toBeNull();
    expect(turn.citations).toEqual([]);
  });

  it("treats missing nested projected fields as empty, not throw", () => {
    const turn = resolveChatTurn({
      content: "hi",
      projected: { status: "completed" },
    });
    expect(turn.citations).toEqual([]);
    expect(turn.interactions).toEqual([]);
    expect(turn.process).toEqual([]);
  });

  it("falls back to reasoningContent when projected has no reasoning", () => {
    const turn = resolveChatTurn({
      content: "答复",
      reasoningContent: "列表里的思考列",
    });
    expect(turn.reasoning).toBe("列表里的思考列");
  });

  it("prefers projected.reasoning over reasoningContent", () => {
    const turn = resolveChatTurn({
      content: "答复",
      reasoningContent: "列表思考",
      projected: { reasoning: "终态思考" },
    });
    expect(turn.reasoning).toBe("终态思考");
  });

  it("keeps ask_user.question from the projected leaf", () => {
    const turn = resolveChatTurn({
      content: "x",
      projected: {
        interactions: [
          {
            kind: "ask_user",
            id: "cp1",
            status: "resolved",
            question: "先做官网还是先做品牌？",
          },
        ],
      },
    });
    expect(turn.interactions[0]).toMatchObject({
      kind: "ask_user",
      id: "cp1",
      status: "resolved",
      question: "先做官网还是先做品牌？",
    });
  });
});
