import {
  patchConversationScratch,
  removeConversationScratch,
} from "@/hooks/useWorkspaces";
import { clearConversationUiState } from "@/lib/clearConversationUiState";
import { previewFromOpenedWindow } from "@/lib/conversationListPreview";
import { purgeConversationRuntimeState } from "@/lib/purgeConversationRuntimeState";
import { queryClient } from "@/lib/queryClient";
import { conversationKeys, workspaceKeys } from "@/lib/queryKeys";
import { notifyError } from "@/lib/toast";
import {
  deleteConversation as apiDeleteConversation,
  duplicateConversation as apiDuplicateConversation,
  renameConversation as apiRenameConversation,
  restoreConversation as apiRestoreConversation,
  listGrouped,
} from "@/services/conversations";
import type { FolderMeta } from "@/services/folders";
import { cacheShellMeta } from "@/services/offlineCache";
import type { Conversation } from "@/stores/conversation";
import { getRuntime } from "@/stores/conversation/selectors";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

/**
 * The conversation list as React Query data (REST 数据层 — the reference slice).
 *
 * `/v1/conversations/grouped` returns folders + conversations in one trip, so the
 * cached value keeps both halves; conversation consumers read the `conversations`
 * half via {@link useConversations}, and the shell seeds the folders store from
 * the `folders` half (folder CRUD still lives in its own store for now).
 *
 * The list is loaded once and then driven optimistically (mirroring the prior
 * hydrate-once + optimistic-mutation model), so it never refetches under the
 * user. The imperative cache helpers below let non-React callers (the SSE turn
 * pipeline, the composer) mutate that same cache.
 */
export interface GroupedConversations {
  folders: FolderMeta[];
  conversations: Conversation[];
}

/** Stable empty list so a component without data keeps a constant reference. */
const EMPTY_CONVERSATIONS: Conversation[] = [];

function readGrouped(): GroupedConversations {
  return (
    queryClient.getQueryData<GroupedConversations>(
      conversationKeys.grouped,
    ) ?? {
      folders: [],
      conversations: [],
    }
  );
}

/** Imperative read of the cached conversation list (for non-React callers). */
export function getConversations(): Conversation[] {
  return readGrouped().conversations;
}

/** Rewrite the cached conversation list, leaving the folders half untouched. */
function writeConversations(
  updater: (list: Conversation[]) => Conversation[],
): void {
  queryClient.setQueryData<GroupedConversations>(
    conversationKeys.grouped,
    (old) => {
      const base = old ?? { folders: [], conversations: [] };
      return { ...base, conversations: updater(base.conversations) };
    },
  );
}

/** Prepend a conversation (or move an existing one to the front, deduped).
 * A null `lastMessagePreview` from create/patch means「未计算」, not「算过是空」—
 * keep the cached sentence so write responses do not blank the sidebar. */
export function upsertConversationFront(conv: Conversation): void {
  writeConversations((list) => {
    const prev = list.find((c) => c.id === conv.id);
    const next =
      conv.lastMessagePreview == null && prev?.lastMessagePreview
        ? { ...conv, lastMessagePreview: prev.lastMessagePreview }
        : conv;
    return [next, ...list.filter((c) => c.id !== conv.id)];
  });
}

/** Drop a conversation from the cached list. */
export function removeConversationFromCache(id: string): void {
  writeConversations((list) => list.filter((c) => c.id !== id));
}

/** Shallow-merge a patch onto one cached conversation (no-op if absent). */
export function patchConversationCache(
  id: string,
  patch: Partial<Conversation>,
): void {
  writeConversations((list) =>
    list.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  );
}

/** Move a conversation to the top and stamp `updatedAt = now` (a turn bumps it
 * into the「今天」group like the backend ordering will on the next reload).
 * Does **not** refresh `lastMessagePreview` — call
 * {@link syncConversationListPreview} at turn close for that. */
export function bumpConversationCache(id: string): void {
  writeConversations((list) => {
    const target = list.find((c) => c.id === id);
    if (!target) return list;
    return [
      { ...target, updatedAt: new Date().toISOString() },
      ...list.filter((c) => c.id !== id),
    ];
  });
}

/**
 * After a turn closes, stamp the sidebar row's `lastMessagePreview` from the
 * in-memory window. The grouped list uses `staleTime: ∞` and
 * {@link bumpConversationCache} only moves / stamps `updatedAt`, so without
 * this the row keeps the server preview from the last hydrate.
 */
export function syncConversationListPreview(conversationId: string): void {
  const listed = getConversations().find((c) => c.id === conversationId);
  if (!listed) return;
  const lastMessagePreview = previewFromOpenedWindow(
    getRuntime(conversationId).messages,
    listed.lastMessagePreview,
  );
  if (lastMessagePreview === listed.lastMessagePreview) return;
  patchConversationCache(conversationId, { lastMessagePreview });
}

/** Undo an optimistic {@link bumpConversationCache}: put the conversation back
 * at `index` and restore its `updatedAt`. */
export function restoreConversationCache(
  id: string,
  index: number,
  updatedAt: string,
): void {
  writeConversations((list) => {
    const target = list.find((c) => c.id === id);
    if (!target) return list;
    const without = list.filter((c) => c.id !== id);
    const at = Math.max(0, Math.min(index, without.length));
    return [
      ...without.slice(0, at),
      { ...target, updatedAt },
      ...without.slice(at),
    ];
  });
}

/** The grouped folders+conversations query — the single network source for the
 * sidebar / conversations list. Loaded once, then optimistic. */
export function useGroupedConversations() {
  const q = useQuery({
    queryKey: conversationKeys.grouped,
    queryFn: listGrouped,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
  // N4-A: keep folder catalog + titles of already-opened conversations warm.
  // putShellMeta only merges into the opened index (never inflates from full list).
  useEffect(() => {
    if (!q.data) return;
    void cacheShellMeta({
      folders: q.data.folders,
      conversations: q.data.conversations,
    });
  }, [q.data]);
  return q;
}

/** Reactive conversation list (server-ordered; consumers re-sort by recency). */
export function useConversations(): Conversation[] {
  return useGroupedConversations().data?.conversations ?? EMPTY_CONVERSATIONS;
}

/**
 * Whether the grouped query has settled (landed or failed).
 *
 * {@link useConversations} / {@link useFolders} both collapse "still loading" to
 * an empty list, which callers cannot distinguish from "this conversation has no
 * folder". Anything that must know a conversation's 归属（本机 / 云端）before
 * acting reads this and waits. Errors count as settled so a failed fetch degrades
 * to the previous behaviour instead of hanging.
 */
export function useGroupedConversationsSettled(): boolean {
  const q = useGroupedConversations();
  return q.data !== undefined || q.isError;
}

/** Persist a title rename, optimistic with rollback on failure. */
export function useRenameConversation() {
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      apiRenameConversation(id, title),
    onMutate: ({ id, title }) => {
      const prev = getConversations().find((c) => c.id === id)?.title ?? null;
      patchConversationCache(id, { title });
      // Keep the files-hub rail label in sync when that cache is warm.
      patchConversationScratch(id, { name: title });
      return { id, prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev != null) {
        patchConversationCache(ctx.id, { title: ctx.prev });
        patchConversationScratch(ctx.id, { name: ctx.prev });
      }
    },
  });
}

/** Soft-delete 成功后的本地收敛：列表 / UI blob / scratch / runtime。 */
export function applyDeletedConversationLocally(id: string): void {
  removeConversationFromCache(id);
  // Purge this conversation's persisted UI prefs (disclosure / drafts /
  // views / canvas-turn / graph-fold) so blob maps don't leak keys for gone
  // conversations (守「表恒收敛不膨胀」).
  clearConversationUiState(id);
  // Drop the files-hub rail section + refetch so open tabs close via
  // FileWorkbench's「workspace gone → close tabs」effect.
  removeConversationScratch(id);
  // In-memory runtime buckets (pausedTurns / interactions /
  // backgroundTasks / processes / terminals / toolOutput).
  purgeConversationRuntimeState(id);
  void queryClient.invalidateQueries({ queryKey: workspaceKeys.list });
}

/** Soft-delete a conversation server-side, then drop it from the cache (delete
 * first so a failed delete leaves the row in place). The chat is recoverable from
 *「最近删除」for the retention window, so that list is refreshed too. */
export function useDeleteConversation() {
  return useMutation({
    mutationFn: (id: string) => apiDeleteConversation(id),
    onSuccess: (_data, id) => {
      applyDeletedConversationLocally(id);
    },
  });
}

/** 最近删除列表已拆；保留「撤销删除」这条路（文件页删除后的 toast）。 */
export function useRestoreConversation() {
  return useMutation({
    mutationFn: (id: string) => apiRestoreConversation(id),
    onError: (err) => notifyError(err, "恢复失败"),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: conversationKeys.grouped,
      });
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.list });
    },
  });
}

/** Clone the transcript through one message (克隆对话). Server-first; on success
 * the returned row is prepended to the sidebar cache so it appears at the top. */
export function useDuplicateConversation() {
  return useMutation({
    mutationFn: ({
      id,
      untilMessageId,
    }: {
      id: string;
      untilMessageId: string;
    }) => apiDuplicateConversation(id, untilMessageId),
    onSuccess: (conv) => upsertConversationFront(conv),
  });
}
