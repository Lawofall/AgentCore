import { api } from "@/services/api";

export type AgentLiveState = "idle" | "running" | "waiting_user";
export type AgentMcpMode = "inherit" | "selected" | "none";

export interface ToolGroupInfo {
  id: string;
  label: string;
  summary: string;
  note?: string | null;
  tools: string[];
}

export interface AgentConfig {
  model_override: MasterModelSlot | null;
  workspace_dir: string | null;
  disabled_tools: string[];
  mcp_mode: AgentMcpMode;
  mcp_server_ids: string[];
  inject_shared_memory: boolean;
  allow_cross_agent_read: boolean;
  master_accessible: boolean;
  max_steps: number | null;
}

export type AgentConfigPatch = Partial<AgentConfig>;

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  model_override: null,
  workspace_dir: null,
  disabled_tools: [],
  mcp_mode: "inherit",
  mcp_server_ids: [],
  inject_shared_memory: true,
  allow_cross_agent_read: true,
  master_accessible: true,
  max_steps: null,
};

export interface AgentCreatePayload {
  name: string;
  agent_md?: string | null;
  pinned?: boolean;
  config?: AgentConfigPatch | null;
}

export interface AgentSummary {
  id: string;
  name: string;
  is_master: boolean;
  pinned: boolean;
  has_unread: boolean;
  state: AgentLiveState;
  queued_count: number;
  model_override?: MasterModelSlot | null;
  has_custom_config?: boolean;
  master_accessible?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AgentListResponse {
  master_id: string;
  items: AgentSummary[];
}

export interface AgentAttachment {
  name: string;
  path: string;
  size_bytes?: number;
  mime_type?: string | null;
  /** Client-only ephemeral data/blob preview URL for image thumbnails (never sent over wire). */
  preview_url?: string;
}

export interface AgentToolStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: string;
  ok?: boolean;
  duration_ms?: number;
  running?: boolean;
  /** 工具自带的展示载荷（`ToolResult.display`），富渲染与折叠摘要读它，不解析 result 文本。 */
  display?: Record<string, unknown> | null;
}

export interface AgentPendingInteraction {
  interaction_id: string;
  kind: "ask_user" | "approval";
  payload: Record<string, unknown>;
}

export interface AgentMessage {
  id: string;
  agent_id: string;
  role: "user" | "assistant" | string;
  source: string;
  status:
    | "running"
    | "waiting_user"
    | "completed"
    | "interrupted"
    | "error"
    | string;
  content: string;
  attachments: AgentAttachment[];
  reasoning: string | null;
  tool_steps: AgentToolStep[];
  pending_interaction: AgentPendingInteraction | null;
  usage: Record<string, unknown> | null;
  created_at: string;
}

export interface AgentDetailResponse {
  agent: AgentSummary;
  config: AgentConfig;
  effective_workspace_dir: string;
  messages: AgentMessage[];
}

export interface AgentQueuedResponse {
  queued: boolean;
  message_id: string;
  queued_count: number;
}

export interface AgentInteractionResponse {
  mode: "resumed" | "continued";
  interaction_id: string;
  message_id?: string | null;
  queued?: number | null;
}

export interface MarkdownDoc {
  path: string;
  content: string;
}

export interface IndexedFile {
  name: string;
  rel_path: string;
  description: string;
  size_bytes: number;
  mtime: number;
}

export interface AgentFilesList {
  agent_md_path: string;
  memories: IndexedFile[];
  memory_total: number;
}

export interface MessageSearchHit {
  message_id: string;
  agent_id: string;
  agent_name: string;
  role: string;
  snippet: string;
  created_at: string;
}

export interface MessageSearchResponse {
  query: string;
  items: MessageSearchHit[];
}

export interface AttachmentUploadResponse {
  name: string;
  path: string;
  size_bytes: number;
  mime_type?: string | null;
}

export interface WorkspaceEntry {
  name: string;
  rel_path: string;
  abs_path: string;
  is_dir: boolean;
  size_bytes: number;
  mtime: number;
}

export interface WorkspaceListResponse {
  root: string;
  rel_path: string;
  entries: WorkspaceEntry[];
}

export interface MasterModelSlot {
  origin: "platform" | "byok";
  model: string;
  provider_id?: string | null;
}

export interface AgentSettings {
  workspace_dir: string | null;
  effective_workspace_dir: string;
  default_workspace_dir: string;
  default_model: MasterModelSlot | null;
  master_model: MasterModelSlot | null;
  tool_groups: ToolGroupInfo[];
}

/** Exact 8-event SSE contract emitted by `/v1/agents/{id}/chat` & `/stream`. */
export type AgentSseEvent =
  | { type: "turn_start"; message_id: string }
  | { type: "reasoning_delta"; delta: string }
  | { type: "content_delta"; delta: string }
  | {
      type: "tool_start";
      tool_call_id: string;
      name: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_end";
      tool_call_id: string;
      name: string;
      result: string;
      ok: boolean;
      duration_ms: number;
      /** 工具自带展示载荷（富渲染 / 折叠摘要读它，不解析 result）。 */
      display?: Record<string, unknown> | null;
    }
  | {
      type: "interaction_required";
      interaction_id: string;
      kind: "ask_user" | "approval";
      payload: Record<string, unknown>;
    }
  | {
      type: "turn_end";
      message_id: string;
      status: string;
      stopped_reason?: string;
      usage?: Record<string, unknown>;
    }
  | { type: "error"; message_id?: string; message: string };

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

export const agentsApi = {
  getMaster: () => api.get<AgentSummary>("/v1/agents/master"),

  list: (query?: string) => {
    const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
    return api.get<AgentListResponse>(`/v1/agents${qs}`);
  },

  create: (payload: AgentCreatePayload) =>
    api.post<AgentSummary>("/v1/agents", payload),

  getDetail: (agentId: string, limit = 200) =>
    api.get<AgentDetailResponse>(
      `/v1/agents/${encodeURIComponent(agentId)}?limit=${limit}`,
    ),

  update: (
    agentId: string,
    patch: {
      name?: string;
      pinned?: boolean;
      model_override?: MasterModelSlot | null;
      config?: AgentConfigPatch | null;
    },
  ) =>
    api.patch<AgentSummary>(`/v1/agents/${encodeURIComponent(agentId)}`, patch),

  delete: (agentId: string) =>
    api.delete<void>(`/v1/agents/${encodeURIComponent(agentId)}`),

  stop: (agentId: string) =>
    api.post<{ stopped: boolean }>(
      `/v1/agents/${encodeURIComponent(agentId)}/stop`,
    ),

  resolveInteraction: (
    agentId: string,
    interactionId: string,
    response: Record<string, unknown>,
  ) =>
    api.post<AgentInteractionResponse>(
      `/v1/agents/${encodeURIComponent(agentId)}/interactions/${encodeURIComponent(interactionId)}`,
      { response },
    ),

  searchMessages: (
    query: string,
    opts?: { agentId?: string; limit?: number },
  ) => {
    const params = new URLSearchParams({ q: query });
    if (opts?.agentId) params.set("agent_id", opts.agentId);
    if (opts?.limit) params.set("limit", String(opts.limit));
    return api.get<MessageSearchResponse>(
      `/v1/agents/search-messages?${params.toString()}`,
    );
  },

  // L1 SHARED.md
  getSharedMemory: () => api.get<MarkdownDoc>("/v1/agents/shared-memory"),
  putSharedMemory: (content: string) =>
    api.put<MarkdownDoc>("/v1/agents/shared-memory", { content }),

  // L2/L3 AGENT.md & memory/*.md
  listFiles: (agentId: string) =>
    api.get<AgentFilesList>(`/v1/agents/${encodeURIComponent(agentId)}/files`),
  readFile: (agentId: string, relPath: string) =>
    api.get<MarkdownDoc>(
      `/v1/agents/${encodeURIComponent(agentId)}/files/${encodePathSegments(relPath)}`,
    ),
  writeFile: (agentId: string, relPath: string, content: string) =>
    api.put<MarkdownDoc>(
      `/v1/agents/${encodeURIComponent(agentId)}/files/${encodePathSegments(relPath)}`,
      { content },
    ),
  deleteFile: (agentId: string, relPath: string) =>
    api.delete<void>(
      `/v1/agents/${encodeURIComponent(agentId)}/files/${encodePathSegments(relPath)}`,
    ),

  // Attachments
  uploadAttachment: (payload: {
    name: string;
    content_base64: string;
    mime_type?: string | null;
  }) => api.post<AttachmentUploadResponse>("/v1/agents/attachments", payload),

  // Global default workspace listing — 只服务 Composer 的 `@` 提及索引（文件页已退休）。
  listWorkspace: (path = "") => {
    const qs = path ? `?path=${encodeURIComponent(path)}` : "";
    return api.get<WorkspaceListResponse>(`/v1/agents/workspace${qs}`);
  },

  // Per-user local Agent settings (workspace_dir, default_model & optional master_model)
  getSettings: () => api.get<AgentSettings>("/v1/agents/settings"),
  updateSettings: (patch: {
    workspace_dir?: string | null;
    default_model?: MasterModelSlot | null;
    master_model?: MasterModelSlot | null;
  }) => api.put<AgentSettings>("/v1/agents/settings", patch),
};
