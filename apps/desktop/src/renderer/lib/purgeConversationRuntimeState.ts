import { useBackgroundProcessStore } from "@/stores/backgroundProcesses";
import { useBrowserSessionsStore } from "@/stores/browserSessions";
import { useInteractionStore } from "@/stores/interactions";
import { usePausedTurnStore } from "@/stores/pausedTurns";
import { useQueuedTurnsStore } from "@/stores/queuedTurns";
import { useToolOutputLiveStore } from "@/stores/toolOutputLive";
import { useUserTerminalStore } from "@/stores/userTerminals";

/**
 * Delete-conversation cleanup for in-memory per-conversation runtime buckets
 * (paused resumes, interactions, handoff tasks, processes / terminals /
 * live tool output / browser sessions / FIFO queue light state).
 * Pair with {@link clearConversationUiState} for persisted UI prefs — both run
 * from {@link useDeleteConversation} onSuccess.
 */
export function purgeConversationRuntimeState(conversationId: string): void {
  usePausedTurnStore.getState().clear(conversationId);
  useInteractionStore.getState().clear(conversationId);
  useBackgroundProcessStore.getState().clearConversation(conversationId);
  useUserTerminalStore.getState().clearConversation(conversationId);
  useToolOutputLiveStore.getState().clearConversation(conversationId);
  useBrowserSessionsStore.getState().clearConversation(conversationId);
  useQueuedTurnsStore.getState().clearConversation(conversationId);
  const browserApi =
    typeof window !== "undefined" ? window.browserApi : undefined;
  void browserApi?.closeConversation?.({ conversationId }).catch((err) => {
    console.warn(
      "[purge] closeConversationBrowserPages failed",
      conversationId,
      err,
    );
  });
}
