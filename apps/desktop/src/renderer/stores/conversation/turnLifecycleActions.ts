import { discardAllPendingChunks } from "@/services/sse/contentBuffer";
import { stopConversation } from "@/services/stopTurn";
import { commitLocalUserStop } from "@/services/turns/helpers";
import { execRuntime, useExecutionStore } from "@/stores/execution";
import { clearInteractionPrompts } from "@/stores/interactionPrompts";
import { conversationHasQueuedTurns } from "@/stores/queuedTurns";
import { createPatchConversation } from "./patchConversation";
import {
  DRAFT_KEY,
  EMPTY_RUNTIME,
  activeRuntime,
  lastAssistantProjectionId,
} from "./runtime";
import type {
  ConversationGet,
  ConversationSet,
  ConversationState,
} from "./state";
import { isTerminalPhase } from "./turnPhase";
import type { Message } from "./types";

type TurnLifecycleActions = Pick<
  ConversationState,
  | "setGenerating"
  | "setAbort"
  | "setTurnPhase"
  | "setExecutionVia"
  | "setWaitingForWorkspaceLock"
  | "setWaitingForDeskProvision"
  | "stopGeneration"
  | "setError"
  | "clearError"
>;

/** 只有 `running` 的回合能被停：`paused` 是等用户续跑的检查点，不是可中断的算力。 */
function canStopCurrentExecution(
  messages: Message[],
  execState: Parameters<typeof execRuntime>[0],
): boolean {
  const mid = lastAssistantProjectionId(messages);
  if (!mid) return false;
  return execRuntime(execState, mid).status === "running";
}

/** Turn lifecycle / phase / error / stopGeneration. */
export function createTurnLifecycleActions(
  set: ConversationSet,
  get: ConversationGet,
): TurnLifecycleActions {
  const patchConversation = createPatchConversation(set);

  return {
    setGenerating: (v, conversationId) =>
      patchConversation(conversationId, () => {
        const id = conversationId ?? get().currentConversationId;
        if (!v && conversationHasQueuedTurns(id)) return { isGenerating: true };
        return { isGenerating: v };
      }),

    setAbort: (a, conversationId) =>
      patchConversation(conversationId, () => ({ abort: a })),

    setTurnPhase: (phase, conversationId) =>
      patchConversation(conversationId, () => ({ turnPhase: phase })),

    setExecutionVia: (via, conversationId) =>
      patchConversation(conversationId, () => ({ executionVia: via })),

    setWaitingForWorkspaceLock: (waiting, conversationId) =>
      patchConversation(conversationId, () => ({
        waitingForWorkspaceLock: waiting,
      })),

    setWaitingForDeskProvision: (waiting, conversationId) =>
      patchConversation(conversationId, () => ({
        waitingForDeskProvision: waiting,
      })),

    stopGeneration: () => {
      const conversationId = get().currentConversationId;
      const key = conversationId ?? DRAFT_KEY;
      const phase = activeRuntime(get()).turnPhase;

      // GAP A：回合已收口（terminal）但执行态还标着 running（收口帧迟到/丢了）→
      // 直接盖终态 + 硬取消，不进入 stopping 等第二次 message_end。
      if (isTerminalPhase(phase)) {
        if (
          !conversationId ||
          !canStopCurrentExecution(
            activeRuntime(get()).messages,
            useExecutionStore.getState(),
          )
        ) {
          return;
        }
        commitLocalUserStop(conversationId);
        void stopConversation(conversationId).catch(() => {
          get().setError(
            "停止请求失败，引擎可能仍在运行",
            () => get().stopGeneration(),
            conversationId,
          );
        });
        return;
      }

      if (phase !== "stopping") {
        get().setTurnPhase("stopping", conversationId);
      }

      // 点击即定格：盖 cancelled + 关生成锁。保持 SSE 不断（不 abort），迟到收口帧
      // 仍入折对账；RPC 失败不得把执行态打回 running。
      discardAllPendingChunks(key);
      clearInteractionPrompts(key);
      commitLocalUserStop(conversationId ?? key);

      if (!conversationId) return;
      void stopConversation(conversationId)
        .then(() => {
          if (get().byId[key]?.turnPhase === "stopping") {
            get().clearError(conversationId);
          }
        })
        .catch(() => {
          const rt = get().byId[key] ?? EMPTY_RUNTIME;
          if (rt.turnPhase !== "stopping") return;
          get().setError(
            "停止请求失败，引擎可能仍在运行",
            () => get().stopGeneration(),
            conversationId,
          );
        });
    },

    setError: (message, retry, conversationId, action) =>
      patchConversation(conversationId, () => ({
        error: message,
        retry,
        errorAction: action ?? null,
      })),

    clearError: (conversationId) =>
      patchConversation(conversationId, () => ({
        error: null,
        retry: null,
        errorAction: null,
      })),
  };
}
