import {
  type AgentAttachment,
  type AgentConfig,
  type AgentConfigPatch,
  type AgentCreatePayload,
  type AgentLiveState,
  type AgentMessage,
  type AgentSseEvent,
  type AgentSummary,
  type MasterModelSlot,
  agentsApi,
} from "@/services/agents";
import { create } from "zustand";

export interface AgentSessionSlice {
  messages: AgentMessage[];
  config: AgentConfig | null;
  effectiveWorkspaceDir: string | null;
  streamingMessageId: string | null;
  queuedCount: number;
  draftInput: string;
  draftAttachments: AgentAttachment[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

function emptySession(): AgentSessionSlice {
  return {
    messages: [],
    config: null,
    effectiveWorkspaceDir: null,
    streamingMessageId: null,
    queuedCount: 0,
    draftInput: "",
    draftAttachments: [],
    loaded: false,
    loading: false,
    error: null,
  };
}

function sortAgents(map: Record<string, AgentSummary>): string[] {
  return Object.values(map)
    .sort((a, b) => {
      if (a.is_master !== b.is_master) return a.is_master ? -1 : 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
    })
    .map((a) => a.id);
}

interface AgentStoreState {
  masterId: string | null;
  agents: Record<string, AgentSummary>;
  agentOrder: string[];
  listLoaded: boolean;
  listLoading: boolean;
  sessions: Record<string, AgentSessionSlice>;

  fetchAgents: () => Promise<void>;
  ensureMaster: () => Promise<AgentSummary>;
  createAgent: (payload: AgentCreatePayload) => Promise<AgentSummary>;
  openAgent: (agentId: string) => Promise<void>;
  renameAgent: (agentId: string, name: string) => Promise<void>;
  togglePin: (agentId: string, pinned: boolean) => Promise<void>;
  setAgentModelOverride: (
    agentId: string,
    modelOverride: MasterModelSlot | null,
  ) => Promise<void>;
  updateAgentConfig: (
    agentId: string,
    configPatch: AgentConfigPatch,
  ) => Promise<AgentSummary>;
  deleteAgent: (agentId: string) => Promise<void>;

  setDraftInput: (agentId: string, text: string) => void;
  addDraftAttachment: (agentId: string, att: AgentAttachment) => void;
  removeDraftAttachment: (agentId: string, index: number) => void;
  clearDraft: (agentId: string) => void;

  appendOptimisticUserMessage: (
    agentId: string,
    content: string,
    attachments: AgentAttachment[],
  ) => string;
  setQueuedCount: (agentId: string, count: number) => void;
  /** 砍掉 `messageId` 这条及其之后的所有消息（编辑重发/重新生成的乐观前奏）。 */
  truncateFrom: (agentId: string, messageId: string) => void;
  /** 乐观追加拿的是 `local_` 临时 id，服务端回传真实 id 后对齐，否则后续操作打不中。 */
  reconcileUserMessageId: (
    agentId: string,
    localId: string,
    realId: string,
  ) => void;
  setSessionError: (agentId: string, error: string | null) => void;
  clearPendingInteraction: (agentId: string, interactionId: string) => void;

  applySseEvent: (agentId: string, event: AgentSseEvent) => void;
  applyRealtimeState: (
    agentId: string,
    state: AgentLiveState,
    hasUnread: boolean,
  ) => void;
  reset: () => void;
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  masterId: null,
  agents: {},
  agentOrder: [],
  listLoaded: false,
  listLoading: false,
  sessions: {},

  fetchAgents: async () => {
    set({ listLoading: true });
    try {
      const res = await agentsApi.list();
      const map: Record<string, AgentSummary> = {};
      for (const item of res.items) {
        map[item.id] = item;
      }
      set({
        masterId: res.master_id,
        agents: map,
        agentOrder: sortAgents(map),
        listLoaded: true,
        listLoading: false,
      });
    } catch {
      set({ listLoading: false });
    }
  },

  ensureMaster: async () => {
    const existingId = get().masterId;
    if (existingId && get().agents[existingId]) {
      return get().agents[existingId];
    }
    const master = await agentsApi.getMaster();
    set((s) => {
      const next = { ...s.agents, [master.id]: master };
      return {
        masterId: master.id,
        agents: next,
        agentOrder: sortAgents(next),
      };
    });
    return master;
  },

  createAgent: async (payload) => {
    const created = await agentsApi.create(payload);
    set((s) => {
      const next = { ...s.agents, [created.id]: created };
      return { agents: next, agentOrder: sortAgents(next) };
    });
    return created;
  },

  openAgent: async (agentId: string) => {
    set((s) => ({
      sessions: {
        ...s.sessions,
        [agentId]: {
          ...(s.sessions[agentId] ?? emptySession()),
          loading: true,
          error: null,
        },
      },
    }));
    try {
      const detail = await agentsApi.getDetail(agentId);
      const runningMsg = [...detail.messages]
        .reverse()
        .find(
          (m) =>
            m.role === "assistant" &&
            (m.status === "running" || m.status === "waiting_user"),
        );
      set((s) => {
        const nextAgents = { ...s.agents, [detail.agent.id]: detail.agent };
        const prev = s.sessions[agentId] ?? emptySession();
        return {
          masterId: detail.agent.is_master ? detail.agent.id : s.masterId,
          agents: nextAgents,
          agentOrder: sortAgents(nextAgents),
          sessions: {
            ...s.sessions,
            [agentId]: {
              ...prev,
              messages: detail.messages,
              config: detail.config,
              effectiveWorkspaceDir: detail.effective_workspace_dir,
              streamingMessageId: runningMsg?.id ?? null,
              queuedCount: detail.agent.queued_count,
              loaded: true,
              loading: false,
              error: null,
            },
          },
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "加载失败";
      set((s) => ({
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...(s.sessions[agentId] ?? emptySession()),
            loading: false,
            error: msg,
          },
        },
      }));
    }
  },

  renameAgent: async (agentId, name) => {
    const updated = await agentsApi.update(agentId, { name });
    set((s) => {
      const next = { ...s.agents, [agentId]: updated };
      return { agents: next, agentOrder: sortAgents(next) };
    });
  },

  togglePin: async (agentId, pinned) => {
    const updated = await agentsApi.update(agentId, { pinned });
    set((s) => {
      const next = { ...s.agents, [agentId]: updated };
      return { agents: next, agentOrder: sortAgents(next) };
    });
  },

  setAgentModelOverride: async (agentId, modelOverride) => {
    const updated = await agentsApi.update(agentId, {
      model_override: modelOverride,
    });
    set((s) => {
      const next = { ...s.agents, [agentId]: updated };
      const prevSession = s.sessions[agentId];
      return {
        agents: next,
        agentOrder: sortAgents(next),
        sessions: prevSession?.config
          ? {
              ...s.sessions,
              [agentId]: {
                ...prevSession,
                config: {
                  ...prevSession.config,
                  model_override: modelOverride,
                },
              },
            }
          : s.sessions,
      };
    });
  },

  updateAgentConfig: async (agentId, configPatch) => {
    const updated = await agentsApi.update(agentId, { config: configPatch });
    const detail = await agentsApi.getDetail(agentId);
    set((s) => {
      const next = { ...s.agents, [agentId]: updated };
      const prevSession = s.sessions[agentId] ?? emptySession();
      return {
        agents: next,
        agentOrder: sortAgents(next),
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prevSession,
            config: detail.config,
            effectiveWorkspaceDir: detail.effective_workspace_dir,
          },
        },
      };
    });
    return updated;
  },

  deleteAgent: async (agentId) => {
    await agentsApi.delete(agentId);
    set((s) => {
      const nextAgents = { ...s.agents };
      delete nextAgents[agentId];
      const nextSessions = { ...s.sessions };
      delete nextSessions[agentId];
      return {
        agents: nextAgents,
        agentOrder: sortAgents(nextAgents),
        sessions: nextSessions,
      };
    });
  },

  setDraftInput: (agentId, text) =>
    set((s) => ({
      sessions: {
        ...s.sessions,
        [agentId]: {
          ...(s.sessions[agentId] ?? emptySession()),
          draftInput: text,
        },
      },
    })),

  addDraftAttachment: (agentId, att) =>
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            draftAttachments: [...prev.draftAttachments, att],
          },
        },
      };
    }),

  removeDraftAttachment: (agentId, index) =>
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            draftAttachments: prev.draftAttachments.filter(
              (_, i) => i !== index,
            ),
          },
        },
      };
    }),

  clearDraft: (agentId) =>
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      return {
        sessions: {
          ...s.sessions,
          [agentId]: { ...prev, draftInput: "", draftAttachments: [] },
        },
      };
    }),

  appendOptimisticUserMessage: (agentId, content, attachments) => {
    const localId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const msg: AgentMessage = {
      id: localId,
      agent_id: agentId,
      role: "user",
      source: "user",
      status: "completed",
      content,
      attachments,
      reasoning: null,
      tool_steps: [],
      pending_interaction: null,
      usage: null,
      created_at: new Date().toISOString(),
    };
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            messages: [...prev.messages, msg],
            error: null,
          },
        },
      };
    });
    return localId;
  },

  setQueuedCount: (agentId, count) =>
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      const ag = s.agents[agentId];
      return {
        agents: ag
          ? { ...s.agents, [agentId]: { ...ag, queued_count: count } }
          : s.agents,
        sessions: {
          ...s.sessions,
          [agentId]: { ...prev, queuedCount: count },
        },
      };
    }),

  truncateFrom: (agentId, messageId) =>
    set((s) => {
      const prev = s.sessions[agentId];
      if (!prev) return s;
      const index = prev.messages.findIndex((m) => m.id === messageId);
      if (index < 0) return s;
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            messages: prev.messages.slice(0, index),
            // 被砍掉的可能是正在流式输出的那条，指针必须跟着失效
            streamingMessageId:
              prev.streamingMessageId === messageId ||
              prev.messages
                .slice(index)
                .some((m) => m.id === prev.streamingMessageId)
                ? null
                : prev.streamingMessageId,
          },
        },
      };
    }),

  reconcileUserMessageId: (agentId, localId, realId) =>
    set((s) => {
      const prev = s.sessions[agentId];
      if (!prev || localId === realId) return s;
      const target = prev.messages.find((m) => m.id === localId);
      if (!target) return s;
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            messages: prev.messages.map((m) =>
              m.id === localId ? { ...m, id: realId } : m,
            ),
          },
        },
      };
    }),

  setSessionError: (agentId, error) =>
    set((s) => ({
      sessions: {
        ...s.sessions,
        [agentId]: {
          ...(s.sessions[agentId] ?? emptySession()),
          error,
        },
      },
    })),

  clearPendingInteraction: (agentId, interactionId) =>
    set((s) => {
      const prev = s.sessions[agentId];
      if (!prev) return s;
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            messages: prev.messages.map((m) =>
              m.pending_interaction?.interaction_id === interactionId
                ? { ...m, pending_interaction: null, status: "running" }
                : m,
            ),
          },
        },
      };
    }),

  applySseEvent: (agentId, event) =>
    set((s) => {
      const prev = s.sessions[agentId] ?? emptySession();
      const ag = s.agents[agentId];
      let messages = prev.messages;
      let streamingMessageId = prev.streamingMessageId;
      let nextState: AgentLiveState | null = null;
      let nextError = prev.error;

      const patchStreamingMsg = (
        updater: (m: AgentMessage) => AgentMessage,
      ): AgentMessage[] => {
        const targetId = streamingMessageId;
        if (!targetId) return messages;
        return messages.map((m) => (m.id === targetId ? updater(m) : m));
      };

      switch (event.type) {
        case "turn_start": {
          streamingMessageId = event.message_id;
          nextState = "running";
          nextError = null;
          const exists = messages.some((m) => m.id === event.message_id);
          if (!exists) {
            messages = [
              ...messages,
              {
                id: event.message_id,
                agent_id: agentId,
                role: "assistant",
                source: "assistant",
                status: "running",
                content: "",
                attachments: [],
                reasoning: null,
                tool_steps: [],
                pending_interaction: null,
                usage: null,
                created_at: new Date().toISOString(),
              },
            ];
          }
          break;
        }
        case "reasoning_delta": {
          messages = patchStreamingMsg((m) => ({
            ...m,
            reasoning: (m.reasoning ?? "") + event.delta,
          }));
          break;
        }
        case "content_delta": {
          messages = patchStreamingMsg((m) => ({
            ...m,
            content: m.content + event.delta,
          }));
          break;
        }
        case "tool_start": {
          messages = patchStreamingMsg((m) => {
            const exists = m.tool_steps.some(
              (t) => t.id === event.tool_call_id,
            );
            if (exists) return m;
            return {
              ...m,
              tool_steps: [
                ...m.tool_steps,
                {
                  id: event.tool_call_id,
                  name: event.name,
                  args: event.args,
                  running: true,
                },
              ],
            };
          });
          break;
        }
        case "tool_end": {
          messages = patchStreamingMsg((m) => ({
            ...m,
            tool_steps: m.tool_steps.map((t) =>
              t.id === event.tool_call_id
                ? {
                    ...t,
                    result: event.result,
                    ok: event.ok,
                    duration_ms: event.duration_ms,
                    display: event.display ?? null,
                    running: false,
                  }
                : t,
            ),
          }));
          break;
        }
        case "interaction_required": {
          nextState = "waiting_user";
          messages = patchStreamingMsg((m) => ({
            ...m,
            status: "waiting_user",
            pending_interaction: {
              interaction_id: event.interaction_id,
              kind: event.kind,
              payload: event.payload,
            },
          }));
          break;
        }
        case "turn_end": {
          nextState = "idle";
          const targetId = event.message_id || streamingMessageId;
          if (targetId) {
            messages = messages.map((m) =>
              m.id === targetId
                ? {
                    ...m,
                    status: event.status,
                    pending_interaction: null,
                    usage: event.usage ?? m.usage,
                    tool_steps: m.tool_steps.map((t) => ({
                      ...t,
                      running: false,
                    })),
                  }
                : m,
            );
          }
          streamingMessageId = null;
          break;
        }
        case "error": {
          nextState = "idle";
          nextError = event.message;
          const targetId = event.message_id || streamingMessageId;
          if (targetId) {
            messages = messages.map((m) =>
              m.id === targetId
                ? {
                    ...m,
                    status: "error",
                    pending_interaction: null,
                    content: m.content || `执行失败：${event.message}`,
                  }
                : m,
            );
          }
          streamingMessageId = null;
          break;
        }
      }

      const nextAgents =
        ag && nextState
          ? {
              ...s.agents,
              [agentId]: {
                ...ag,
                state: nextState,
                updated_at: new Date().toISOString(),
              },
            }
          : s.agents;

      return {
        agents: nextAgents,
        agentOrder: ag && nextState ? sortAgents(nextAgents) : s.agentOrder,
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            messages,
            streamingMessageId,
            error: nextError,
          },
        },
      };
    }),

  applyRealtimeState: (agentId, state, hasUnread) =>
    set((s) => {
      const ag = s.agents[agentId];
      if (!ag) return s;
      const next = {
        ...s.agents,
        [agentId]: {
          ...ag,
          state,
          has_unread: hasUnread,
          updated_at: new Date().toISOString(),
        },
      };
      return { agents: next, agentOrder: sortAgents(next) };
    }),

  reset: () =>
    set({
      masterId: null,
      agents: {},
      agentOrder: [],
      listLoaded: false,
      listLoading: false,
      sessions: {},
    }),
}));
