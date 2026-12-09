import { useConversations } from "@/hooks/useConversations";
import { useChatPaneId } from "@/lib/chatPane";
import { heldUserMessageIds } from "@/lib/pendingUserMessage";
import {
  useActiveMemoryUpdates,
  useActiveMessages,
} from "@/stores/conversation";
import { useExecutionStore } from "@/stores/execution";
import {
  usePermissionChanges,
  usePermissionChangesSync,
} from "@/stores/permissionChanges";
import { useQueuedTurns } from "@/stores/queuedTurns";
import { useMemo } from "react";
import { CompactionDivider } from "./CompactionDivider";
import { MemoryUpdateCard } from "./MemoryUpdateCard";
import { MessageBubble } from "./MessageBubble";
import { PermissionChangeLine } from "./PermissionChangeLine";
import { mergeTimeline } from "./messageTimeline";

// Auto-scroll lives in ChatView's useChatScroll: it owns the scroll container
// and only follows new content while the user is already at the bottom.
export function MessageList() {
  const conversationId = useChatPaneId();
  const conversations = useConversations();
  const compactedThrough = conversationId
    ? (conversations.find((c) => c.id === conversationId)?.compactedThrough ??
      null)
    : null;
  const messages = useActiveMessages();
  const queued = useQueuedTurns(conversationId);
  const executionById = useExecutionStore((s) => s.byId);
  const visibleMessages = useMemo(() => {
    const receivedUserMessageIds: string[] = [];
    for (const runtime of Object.values(executionById)) {
      for (const item of runtime.userInterjections ?? []) {
        if (item.status === "received" && item.userMessageId) {
          receivedUserMessageIds.push(item.userMessageId);
        }
      }
    }
    const held = heldUserMessageIds(
      queued
        .map((entry) => entry.messageId)
        .filter((id): id is string => Boolean(id)),
      receivedUserMessageIds,
    );
    if (held.size === 0) return messages;
    return messages.filter(
      (message) => message.role !== "user" || !held.has(message.id),
    );
  }, [messages, queued, executionById]);
  // 记忆更新对话内可见 (§1.6): offline-consolidation「记忆已更新」cards are merged into
  // the timeline by their `anchor_at` — the end of the window of turns they folded, not the
  // (much later) row-insert time — so each sits right after those turns and scrolls into
  // history as the conversation continues, instead of永久钉在尾部堆叠 (which made stale
  // cards float below every new turn).
  const memoryUpdates = useActiveMemoryUpdates();

  // 权限模式切换系统行 (原侧栏安全台账「权限模式 A → B」条目): 数据源是会话级审计 REST，打开
  // 会话拉一次，切换成功后由 PermissionAxesBadge 命令式重拉；按时间戳并入时间线、锚到它生效
  // 的那一回合之前。
  usePermissionChangesSync(conversationId);
  const presetChanges = usePermissionChanges(conversationId);

  const items = useMemo(
    () =>
      mergeTimeline(
        visibleMessages,
        memoryUpdates,
        presetChanges,
        compactedThrough,
      ),
    [visibleMessages, memoryUpdates, presetChanges, compactedThrough],
  );

  return (
    <div className="min-w-0 max-w-full space-y-6">
      {items.map((it) =>
        it.kind === "message" ? (
          <MessageBubble key={it.key} message={it.msg} />
        ) : it.kind === "memory" ? (
          <MemoryUpdateCard key={it.key} update={it.update} />
        ) : it.kind === "compaction" ? (
          <CompactionDivider key={it.key} />
        ) : (
          <PermissionChangeLine key={it.key} change={it.change} />
        ),
      )}
    </div>
  );
}
