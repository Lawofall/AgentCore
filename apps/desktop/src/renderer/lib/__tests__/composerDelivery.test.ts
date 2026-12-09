import {
  isLiveCoordinatingTurn,
  resolveDefaultDelivery,
  resolveOccupiedShortcutDelivery,
} from "@/lib/composerDelivery";
import { useConversationStore } from "@/stores/conversation";
import { useExecutionStore } from "@/stores/execution";
import { beforeEach, describe, expect, it } from "vitest";

const CID = "conv-delivery";

beforeEach(() => {
  useConversationStore.setState({ currentConversationId: null, byId: {} });
  useExecutionStore.setState({ byId: {} });
  useConversationStore.getState().switchConversation(CID);
});

/** 造一条「回合仍在跑」的执行态，返回该助手泡 id。 */
function seedRunningExecution(): string {
  useConversationStore.getState().createAssistantMessage(CID);
  const messages = useConversationStore.getState().byId[CID]?.messages ?? [];
  const aid = messages[0]?.id;
  if (!aid) throw new Error("expected an assistant message");
  useExecutionStore.getState().setStatus("running", aid);
  return aid;
}

describe("composerDelivery", () => {
  it("空闲 → steer", () => {
    expect(resolveDefaultDelivery(false, CID)).toBe("steer");
  });

  it("生成中但执行态未 running → queue", () => {
    useConversationStore.getState().createAssistantMessage(CID);
    expect(isLiveCoordinatingTurn(CID)).toBe(false);
    expect(resolveDefaultDelivery(true, CID)).toBe("queue");
  });

  it("执行态 running + 生成中 → queue", () => {
    seedRunningExecution();
    expect(isLiveCoordinatingTurn(CID)).toBe(true);
    expect(resolveDefaultDelivery(true, CID)).toBe("queue");
  });

  it("生成灯灭但回合还在跑 → 仍是这桌（非空闲）", () => {
    seedRunningExecution();
    expect(isLiveCoordinatingTurn(CID)).toBe(true);
    expect(resolveDefaultDelivery(false, CID)).toBe("steer");
    expect(resolveOccupiedShortcutDelivery(CID)).toBe("steer");
  });

  it("经典散文快捷键 → queue；工具步还在跑 → steer", () => {
    useConversationStore.getState().createAssistantMessage(CID);
    expect(resolveOccupiedShortcutDelivery(CID)).toBe("queue");
    const runtime = useConversationStore.getState().byId[CID];
    const message = runtime?.messages[0];
    if (runtime == null || message == null) {
      throw new Error("expected a live assistant message");
    }
    useConversationStore.setState({
      byId: {
        [CID]: {
          ...runtime,
          messages: [
            {
              ...message,
              process: [
                {
                  kind: "tool",
                  id: "t1",
                  tool_name: "read_file",
                  arguments: {},
                  result: null,
                  status: "running",
                },
              ],
            },
          ],
        },
      },
    });
    expect(resolveOccupiedShortcutDelivery(CID)).toBe("steer");
  });
});
