import { api } from "@/services/api";
import type { FolderMeta } from "@/services/folders";
import { normalizeAxes } from "@/services/permissionAxes";
import { trashBareConversationScratch } from "@/services/trashBareScratch";
import type { Conversation } from "@/stores/conversation";
import type { components } from "@/types/api.generated";

// REST DTOs generated from the backend OpenAPI spec (root `pnpm gen:types`), aliased to
// the local names so the mappers below read unchanged (API 开发规范, 渐进迁移).
type Schemas = components["schemas"];

/** A conversation row from the list/detail endpoints (server-shaped). */
type BackendConversation = Schemas["ConversationSummary"] & {
  /** List preview; field name is fixed even if OpenAPI lags the payload. */
  last_message_preview?: string | null;
  /** Present once OpenAPI includes the field; older generated types omit it. */
  context_cut_undoable?: boolean;
  /** Present once OpenAPI includes the field; older generated types omit it. */
  model_override?: Conversation["modelOverride"];
};
/** Folders + ungrouped conversations in one trip (`/v1/conversations/grouped`). */
type GroupedConversationsResponse = Schemas["GroupedConversationsResponse"];

/** Placeholder shown until the backend generates a title (or for empty ones). */
const UNTITLED = "新对话";

/** Align with backend ``TITLE_MAX_CHARS`` (conversation title mint / fallback). */
export const TITLE_MAX_CHARS = 30;

/** Sidebar provisional title from the first user message (before ``title_generated``). */
export function provisionalConversationTitle(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return UNTITLED;
  return trimmed.length > TITLE_MAX_CHARS
    ? `${trimmed.slice(0, TITLE_MAX_CHARS)}…`
    : trimmed;
}

function toConversation(c: BackendConversation): Conversation {
  return {
    id: c.id,
    title: c.title?.trim() || UNTITLED,
    updatedAt: c.updated_at,
    // The list/grouped endpoints carry message_count (0 for an unsent chat).
    messageCount: c.message_count ?? 0,
    lastMessagePreview: c.last_message_preview?.trim() || null,
    folderId: c.folder_id ?? null,
    localContainerRootId: c.local_container_root_id ?? null,
    pinned: c.pinned ?? false,
    archived: c.archived ?? false,
    permissionAxes: normalizeAxes(c.permission_axes ?? undefined),
    assemblyId: c.assembly_id ?? null,
    modelOverride: c.model_override ?? null,
    contextCompacted: c.context_compacted ?? false,
    compactedThrough: c.compacted_through ?? null,
    contextCutUndoable: c.context_cut_undoable ?? false,
    ...(c.context_gap
      ? {
          contextGap: {
            droppedMessages: c.context_gap.dropped_messages,
            recoveryAt: c.context_gap.recovery_at ?? null,
          },
        }
      : {}),
  };
}

/**
 * Load folders + every conversation (each tagged with its `folderId`) in one
 * round trip (§七). The flat conversation list stays the store's source of
 * truth; the shell / composer read a conversation's row from it.
 */
export async function listGrouped(): Promise<{
  folders: FolderMeta[];
  conversations: Conversation[];
}> {
  const res = await api.get<GroupedConversationsResponse>(
    "/v1/conversations/grouped",
  );
  const folders: FolderMeta[] = res.folders.map((f) => ({
    id: f.id,
    name: f.name,
    mode: f.mode,
    localRootId: f.local_root_id ?? null,
    localSubpath: f.local_subpath ?? null,
    relPath: null,
    parentRelPath: null,
  }));
  const conversations = [
    ...res.folders.flatMap((f) => f.conversations.map(toConversation)),
    ...res.ungrouped.map(toConversation),
  ];
  return { folders, conversations };
}

/**
 * Soft-delete a conversation server-side — recoverable for the retention window
 * (撤销删除 → {@link restoreConversation}).
 *
 * The two side effects below are *not* part of that recovery and never claim to be:
 * a 裸聊's local scratch goes to the OS recycle bin (restore it from there), and this
 * device's session roots are dropped.
 */
export async function deleteConversation(id: string): Promise<void> {
  await api.delete(`/v1/conversations/${id}`);
  // 裸聊本地 scratch → 系统回收站（软删）；项目共享目录不动。
  void trashBareConversationScratch(id);
  // W3: drop conversation session roots on this device (server grant rows cleared too).
  void window.fsApi?.clearSessionReadonlyRoots?.(id);
}

/**
 * Restore a deleted conversation. Past the retention window the server answers 409
 * (「该对话已被清理」) — a real window, not something to retry around.
 *
 * The returned row is the live conversation, back in the project / permission
 * state it was deleted in.
 */
export async function restoreConversation(id: string): Promise<Conversation> {
  const res = await api.post<BackendConversation>(
    `/v1/conversations/trash/${id}/restore`,
  );
  return toConversation(res);
}

/** Persist a new conversation title. */
export async function renameConversation(
  id: string,
  title: string,
): Promise<void> {
  await api.patch(`/v1/conversations/${id}`, { title });
}

/**
 * Local-first parallel title mint (``POST …/auto-title``).
 * Awaits the shared server mint core (user message only; no assistant reply).
 * Returns the resulting title, or ``null`` on failure (caller keeps provisional).
 */
export async function requestAutoTitle(
  conversationId: string,
  userMessage: string,
): Promise<string | null> {
  const trimmed = userMessage.trim();
  if (!trimmed) return null;
  try {
    const res = await api.post<{ title: string }>(
      `/v1/conversations/${conversationId}/auto-title`,
      { user_message: trimmed },
    );
    const title = res.title?.trim();
    return title || null;
  } catch {
    return null;
  }
}

/** Clone the transcript through one message into a new conversation (克隆对话).
 * ``untilMessageId`` is the cutoff (that row and every earlier one). Returns the
 * new row — same folder as the source, titled ``{stem} (n)``. */
export async function duplicateConversation(
  id: string,
  untilMessageId: string,
): Promise<Conversation> {
  const res = await api.post<BackendConversation>(
    `/v1/conversations/${id}/duplicate`,
    { until_message_id: untilMessageId },
  );
  return toConversation(res);
}

export interface ContextCutPreview {
  summary: string;
  keepMessageId: string;
  foldThrough: string;
  foldDigest: string;
  foldedCount: number;
}

/** Summarize everything still in the window before this message. Does not write. */
export async function previewContextCut(
  id: string,
  messageId: string,
): Promise<ContextCutPreview> {
  const res = await api.post<{
    summary: string;
    keep_message_id: string;
    fold_through: string;
    fold_digest: string;
    folded_count: number;
  }>(`/v1/conversations/${id}/context-cut/preview`, {
    message_id: messageId,
  });
  return {
    summary: res.summary,
    keepMessageId: res.keep_message_id,
    foldThrough: res.fold_through,
    foldDigest: res.fold_digest,
    foldedCount: res.folded_count,
  };
}

/** Store the prose the user confirmed. The server reattaches the identity ledger. */
export async function commitContextCut(
  id: string,
  messageId: string,
  foldDigest: string,
  summary: string,
): Promise<Conversation> {
  const res = await api.post<BackendConversation>(
    `/v1/conversations/${id}/context-cut`,
    { message_id: messageId, fold_digest: foldDigest, summary },
  );
  return toConversation(res);
}

/** Restore compaction to the moment before the latest cut. */
export async function undoContextCut(id: string): Promise<Conversation> {
  const res = await api.post<BackendConversation>(
    `/v1/conversations/${id}/context-cut/undo`,
  );
  return toConversation(res);
}

/**
 * 换这场用的装配。传 id 钉住；传 `null` 再钉账号回落。
 * 不可用 / 越权时后端返 422（由调用方 toast 呈现）。
 */
export async function setConversationModelProfile(
  id: string,
  profileId: string | null,
): Promise<Conversation> {
  const assembly_id = profileId?.trim() ? profileId.trim() : null;
  const res = await api.patch<BackendConversation>(`/v1/conversations/${id}`, {
    assembly_id,
  });
  return toConversation(res);
}

/** 换这场用的模型。传对象覆盖装配；传 `null` 再跟装配。 */
export async function setConversationModelOverride(
  id: string,
  override: Conversation["modelOverride"],
): Promise<Conversation> {
  const res = await api.patch<BackendConversation>(`/v1/conversations/${id}`, {
    model_override: override,
  });
  return toConversation(res);
}
