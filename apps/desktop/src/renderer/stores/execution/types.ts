import type { ContextBlockWire } from "@/types/events";

// Re-exported so「收到的上下文」renders the blocks from the store's contract
// without reaching into the wire types directly.
export type { ContextBlockWire } from "@/types/events";

/**
 * 一回合的执行态。单 Agent 回合只有一条时间线（`message.process`），所以这里不再有
 * 计划 / 队员 / 波次——只有「这回合现在是什么状态」和几条回合级的旁路事实。
 */
export type ExecutionStatus =
  /** 没有这条消息的执行槽：这回合没有可读的执行态（≠ 还在跑）。 */
  | "idle"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

/** A turn's settled outcome, attested by the server (`message_end.outcome`). */
export type AttestedOutcome = "ok" | "partial" | "paused" | "error";

/** Tool name → English action label, shared by the tool rows and the live
 * composing progress line. A label-only twin of MessageBubble's TOOL_META (which
 * also couples a lucide icon, so it can't live in the store); keep the two in
 * sync. An unknown tool falls back to its raw name. */
export const TOOL_LABELS: Record<string, string> = {
  web_search: "Search web",
  web_fetch: "Read page",
  grep: "Grep code",
  code_search: "Search code",
  run: "Run",
  code_execute: "Run code",
  terminal: "Run terminal",
  test_run: "Run tests",
  git: "Git",
  read: "Read file",
  write: "Write file",
  file_list: "List dir",
  glob: "Glob",
  list_folders: "List folders",
  resolve_folder: "Resolve folder",
  folders: "Folders",
  create_folder: "Create folder",
  delete_folder: "Delete folder",
  edit: "Edit file",
  file_delete: "Delete file",
  file_move: "Move file",
  file_copy: "Copy file",
  mkdir: "Make dir",
  file_batch: "Batch files",
  md_to_docx: "Export Word",
  md_to_pdf: "Export PDF",
  md_export: "Export document",
  code_diagnostics: "Check types",
  ask_user: "Ask you",
  consult_skill: "Consult skill",
  consult_memory: "Consult memory",
  consult_rule: "Consult rule",
  consult: "Consult",
  remember: "Remember",
  update_folder_profile: "Update folder profile",
  search_conversations: "Search conversations",
  read_conversation: "Read conversation",
  revise: "Revise",
  docs_read: "Read doc",
  docs_write: "Write doc",
  external_mount_readonly: "Mount folder",
  browser: "Browser",
  browser_navigate: "Navigate",
  browser_click: "Click",
  browser_type: "Type",
  browser_scroll: "Scroll",
  browser_snapshot: "Snapshot",
  browser_screenshot: "Screenshot",
  browser_console: "Console",
  // 本机 Host（第三能力面）— keep in sync with TOOL_META.
  host: "Host",
  host_ping: "Host ping",
  host_info: "Host info",
  host_audio_devices: "Audio devices",
  host_storage: "Host storage",
  host_power: "Host power",
  host_network_summary: "Network summary",
  host_apps: "Host apps",
  host_os_log_summary: "OS log summary",
  host_shell: "Host shell",
  host_open_settings: "Open settings",
  host_audio_set_default: "Set default audio",
  host_service_restart: "Restart service",
  host_package_install: "Install package",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

/** Display label for thinking: vendor effort token when stamped, otherwise
 * thinking on/off. Provider `thinking` plus optional `run_completed.reasoning_effort`. */
export function reasoningMeta(
  thinking: boolean,
  effort?: string | null,
): {
  short: string;
  label: string;
  description: string;
} {
  if (!thinking)
    return {
      short: "非思考",
      label: "非思考",
      description: "不走思考链。",
    };
  const token = effort?.trim() ?? "";
  if (token)
    return {
      short: token,
      label: token,
      description: `思考强度 ${token}（厂商档）。`,
    };
  return {
    short: "思考",
    label: "思考",
    description: "走思考链。",
  };
}

/** Mid-flight user interjection (`user_interjection` · 经典 steer).
 * Same interjectionId keeps latest status
 * (received → injected | queued | failed). */
export type UserInterjectionStatus =
  | "received"
  | "injected"
  | "addressed"
  | "queued"
  | "failed"
  | string;

export interface UserInterjectionAttachment {
  name: string;
  workspacePath?: string;
  binary?: boolean;
}

export interface UserInterjectionMention {
  agentId: string;
  role: string;
}

export interface UserInterjection {
  interjectionId: string;
  content: string;
  status: UserInterjectionStatus;
  note: string | null;
  /** 落库用户行。received 时时间线不画；injected / addressed 时按这个 id 放入。 */
  userMessageId?: string;
  attachments?: UserInterjectionAttachment[];
  /** Soft `@` role chips on the interjection bubble (prompt hint, not a hard route). */
  agentMentions?: UserInterjectionMention[];
}

/**
 * The execution state of a single assistant message's turn. Keyed by assistant
 * message id so every turn in a conversation keeps its own slot: the live turn
 * streams into its message's slot, and a reloaded turn hydrates its slot once
 * from the persisted journal.
 */
export interface ExecutionRuntime {
  status: ExecutionStatus;
  /** 用户插话（`user_interjection`；同 interjectionId 保最新）。DURABLE。 */
  userInterjections: UserInterjection[];
  /** Server-attested `message_end.outcome`. The turn arbiter consumes this as
   * `attestedKind`; local delivery bits are fallback only. */
  attestedOutcome: AttestedOutcome | null;
}

/**
 * A persisted turn journal for one assistant message (`messages.runs`): the
 * turn's ordered SSE events plus its finish reason. Replayed client-side through
 * the same fold as the live stream to rebuild a past turn's timeline on reload.
 *
 * 旧的多 Agent journal 里夹着 `run_plan` / `run_*` / `escalation_*` 事件——
 * 读取时静默跳过（未知事件兜底），历史对话的正文与时间线照旧可读。
 */
export interface ExecutionJournal {
  events: import("@/types/events").SSEEvent[];
  finishReason: string;
  /**
   * False when REST list dropped bulky journal events; the message detail fetch
   * completes it before hydrate. Absent on live SSE journals and pre-slim opened
   * cache (treat as complete).
   */
  eventsComplete?: boolean;
  /**
   * Structured turn failure from journal ``turn_end.error`` (cold reload / duck
   * path). Live SSE usually lifts this onto ``Message.error``; keep optional here
   * so ``visibleMessageText`` / export can still read runs.error.
   */
  error?: { code?: string; message?: string } | null;
}

/** `run_context` blocks accumulated for this turn's main agent (上下文传递可视化). */
export type ReceivedContext = ContextBlockWire[];
