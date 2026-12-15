import { useAgentStore } from "@/stores/agents";
import { beforeEach, describe, expect, it } from "vitest";

type Msg = ReturnType<
  typeof useAgentStore.getState
>["sessions"][string]["messages"][number];

function msg(id: string, role: "user" | "assistant", content: string): Msg {
  return {
    id,
    agent_id: "ag_1",
    role,
    source: role === "user" ? "user" : "assistant",
    status: "completed",
    content,
    attachments: [],
    reasoning: null,
    tool_steps: [],
    pending_interaction: null,
    usage: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

function seedSession(
  messages: Msg[],
  streamingMessageId: string | null = null,
) {
  useAgentStore.setState({
    sessions: {
      ag_1: {
        messages,
        config: null,
        effectiveWorkspaceDir: null,
        streamingMessageId,
        queuedCount: 0,
        draftInput: "",
        draftAttachments: [],
        loaded: true,
        loading: false,
        error: null,
      },
    },
  });
}

describe("useAgentStore", () => {
  beforeEach(() => {
    useAgentStore.getState().reset();
  });

  it("applies the 8-event SSE lifecycle cleanly into session messages", () => {
    const agentId = "ag_1";
    useAgentStore.setState({
      masterId: "m_1",
      agents: {
        ag_1: {
          id: "ag_1",
          name: "本地向量库调研",
          is_master: false,
          pinned: false,
          has_unread: false,
          state: "idle",
          queued_count: 0,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      },
      agentOrder: ["ag_1"],
    });

    const store = useAgentStore.getState();
    store.applySseEvent(agentId, { type: "turn_start", message_id: "msg_1" });
    store.applySseEvent(agentId, {
      type: "reasoning_delta",
      delta: "先查目录",
    });
    store.applySseEvent(agentId, {
      type: "tool_start",
      tool_call_id: "tc_1",
      name: "list_dir",
      args: {},
    });
    store.applySseEvent(agentId, {
      type: "interaction_required",
      interaction_id: "int_1",
      kind: "approval",
      payload: { tool_name: "run_command", args: { command: "rm -rf tmp" } },
    });

    let slice = useAgentStore.getState().sessions[agentId];
    expect(useAgentStore.getState().agents[agentId].state).toBe("waiting_user");
    expect(slice.messages[0].pending_interaction?.interaction_id).toBe("int_1");

    store.applySseEvent(agentId, {
      type: "tool_end",
      tool_call_id: "tc_1",
      name: "list_dir",
      result: "ok",
      ok: true,
      duration_ms: 12,
    });
    store.applySseEvent(agentId, {
      type: "content_delta",
      delta: "已完成调研。",
    });
    store.applySseEvent(agentId, {
      type: "turn_end",
      message_id: "msg_1",
      status: "completed",
    });

    slice = useAgentStore.getState().sessions[agentId];
    expect(useAgentStore.getState().agents[agentId].state).toBe("idle");
    expect(slice.streamingMessageId).toBeNull();
    expect(slice.messages[0].content).toBe("已完成调研。");
    expect(slice.messages[0].reasoning).toBe("先查目录");
    expect(slice.messages[0].tool_steps[0].ok).toBe(true);
    expect(slice.messages[0].pending_interaction).toBeNull();
  });

  it("patches realtime state and preserves Master > pinned > recency order", () => {
    useAgentStore.setState({
      masterId: "m_1",
      agents: {
        a_old: {
          id: "a_old",
          name: "旧任务",
          is_master: false,
          pinned: false,
          has_unread: false,
          state: "idle",
          queued_count: 0,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        a_pin: {
          id: "a_pin",
          name: "置顶任务",
          is_master: false,
          pinned: true,
          has_unread: false,
          state: "idle",
          queued_count: 0,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        m_1: {
          id: "m_1",
          name: "主 Agent",
          is_master: true,
          pinned: false,
          has_unread: false,
          state: "idle",
          queued_count: 0,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      },
      agentOrder: ["m_1", "a_pin", "a_old"],
    });

    useAgentStore.getState().applyRealtimeState("a_old", "waiting_user", true);
    const st = useAgentStore.getState();
    expect(st.agents.a_old.state).toBe("waiting_user");
    expect(st.agents.a_old.has_unread).toBe(true);
    expect(st.agentOrder).toEqual(["m_1", "a_pin", "a_old"]);
  });

  it("truncateFrom 砍掉锚点及之后，并让失效的流式指针归零", () => {
    seedSession(
      [
        msg("u1", "user", "第一句"),
        msg("a1", "assistant", "答一"),
        msg("u2", "user", "第二句"),
        msg("a2", "assistant", "答二"),
      ],
      "a2",
    );

    useAgentStore.getState().truncateFrom("ag_1", "u1");
    let slice = useAgentStore.getState().sessions.ag_1;
    expect(slice.messages).toEqual([]);
    expect(slice.streamingMessageId).toBeNull();

    seedSession(
      [
        msg("u1", "user", "第一句"),
        msg("a1", "assistant", "答一"),
        msg("u2", "user", "第二句"),
      ],
      "a1",
    );
    useAgentStore.getState().truncateFrom("ag_1", "u2");
    slice = useAgentStore.getState().sessions.ag_1;
    expect(slice.messages.map((m) => m.id)).toEqual(["u1", "a1"]);
    // 被砍的是别人，正在跑的那条不受牵连
    expect(slice.streamingMessageId).toBe("a1");
  });

  it("truncateFrom 打不中任何消息时原样不动", () => {
    seedSession([msg("u1", "user", "第一句")]);
    const before = useAgentStore.getState().sessions.ag_1;
    useAgentStore.getState().truncateFrom("ag_1", "nope");
    expect(useAgentStore.getState().sessions.ag_1).toBe(before);
  });

  it("reconcileUserMessageId 把乐观临时 id 换成服务端真实 id", () => {
    seedSession([msg("local_1", "user", "排队里那句")]);
    useAgentStore
      .getState()
      .reconcileUserMessageId("ag_1", "local_1", "real_1");
    expect(useAgentStore.getState().sessions.ag_1.messages[0].id).toBe(
      "real_1",
    );
  });
});
