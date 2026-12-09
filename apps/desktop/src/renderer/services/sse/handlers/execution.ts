import {
  TREE_WRITE_TOOLS,
  notifyConversationWorkspaceTree,
} from "@/components/files/notifyConversationWorkspaceTree";
import { EXECUTION_RECORD_TOOLS } from "@/lib/executionRecords";
import type { BrowserHostKind } from "@/services/browserSessions";
import { insertUserRowOnce } from "@/services/turns/queuedTurnLocal";
import { useBrowserSessionsStore } from "@/stores/browserSessions";
import { useConversationStore } from "@/stores/conversation";
import {
  useExecutionStore,
  userInterjectionFromPayload,
} from "@/stores/execution";
import { useToolOutputLiveStore } from "@/stores/toolOutputLive";
import type {
  RunContextPayload,
  SSEEvent,
  ToolUseEndPayload,
  ToolUseProgressPayload,
  ToolUseStartPayload,
} from "@/types/events";
import { growCaptainContext } from "../captainContext";
import { flushPendingContent } from "../contentBuffer";
import { execMessageId } from "../helpers";
import type { DispatchContext } from "../types";

function rememberedInterjection(interjectionId: string) {
  for (const runtime of Object.values(useExecutionStore.getState().byId)) {
    const hit = runtime.userInterjections?.find(
      (item) => item.interjectionId === interjectionId,
    );
    if (hit) return hit;
  }
  return undefined;
}

/**
 * 单 Agent 回合的执行事实。多 Agent 的 `run_*` / `escalation_*` / `run_plan`
 * 已经从契约里消失；这里只剩三条真事：主 Agent 收到的上下文、用户插话、
 * 工具调用（工具卡片本来就住在对话 store 的 `process` 里）。
 */
export function handleExecutionEvent(
  event: SSEEvent,
  ctx: DispatchContext,
): boolean {
  const { conversationId } = ctx;

  switch (event.type) {
    // 收到的上下文（上下文传递可视化）：主 Agent 开口时的 system / 历史 / 请求块，
    // 之后每次续读还会再发一次，所以累加（`message_start` 会清空重建）。
    case "run_context": {
      const p = event.payload as RunContextPayload;
      const grown = growCaptainContext(conversationId, p.blocks);
      useConversationStore
        .getState()
        .setCaptainContext(grown, conversationId);
      return true;
    }
    case "user_interjection": {
      const leaf = userInterjectionFromPayload(event.payload);
      if (leaf) {
        if (leaf.status === "injected" || leaf.status === "addressed") {
          const prior = rememberedInterjection(leaf.interjectionId);
          insertUserRowOnce(conversationId, {
            id: leaf.userMessageId || prior?.userMessageId || "",
            content: leaf.content || prior?.content || "",
            attachments: leaf.attachments ?? prior?.attachments,
            agentMentions: leaf.agentMentions ?? prior?.agentMentions,
          });
        }
        const mid = execMessageId(conversationId);
        if (mid) {
          useExecutionStore.getState().upsertUserInterjection(leaf, mid);
        }
        // 零宽 positional marker：flush 缓冲正文后钉到当时 process 末尾（同 id dedup）。
        flushPendingContent(conversationId);
        useConversationStore
          .getState()
          .stampUserInterjectionMarker(leaf.interjectionId, conversationId);
      }
      return true;
    }
    case "tool_use_start": {
      const startPayload = event.payload as ToolUseStartPayload;
      flushPendingContent(conversationId);
      if (EXECUTION_RECORD_TOOLS.has(startPayload.tool_name)) {
        useToolOutputLiveStore.getState().seed({
          toolCallId: startPayload.tool_call_id,
          toolName: startPayload.tool_name,
          conversationId,
        });
      }
      useConversationStore
        .getState()
        .addProcessTool(
          startPayload,
          conversationId,
          Date.parse(event.timestamp) || Date.now(),
        );
      return true;
    }
    case "tool_use_end": {
      const endPayload = event.payload as ToolUseEndPayload;
      flushPendingContent(conversationId);
      // 结束态权威输出在 display；保留 live buffer 至会话清理，供竞态帧回落。
      if (EXECUTION_RECORD_TOOLS.has(endPayload.tool_name)) {
        useToolOutputLiveStore.getState().markEnded(endPayload.tool_call_id);
      }
      // A 推送绑页：browser 成功 display 带 session_id → 右坞 upsert。
      const display = endPayload.display as
        | {
            kind?: unknown;
            session_id?: unknown;
            host_kind?: unknown;
            url?: unknown;
            title?: unknown;
          }
        | null
        | undefined;
      const sessionId =
        display?.kind === "browser" && typeof display.session_id === "string"
          ? display.session_id.trim()
          : "";
      if (conversationId && sessionId) {
        const hostKind: BrowserHostKind =
          display?.host_kind === "local" || display?.host_kind === "sandbox"
            ? display.host_kind
            : "sandbox";
        useBrowserSessionsStore.getState().upsertServerSession(conversationId, {
          sessionId,
          hostKind,
          control: "agent",
          url: typeof display?.url === "string" ? display.url : null,
          title: typeof display?.title === "string" ? display.title : null,
        });
      }
      useConversationStore
        .getState()
        .endProcessTool(endPayload, conversationId);
      if (
        ctx.replay !== true &&
        endPayload.status === "success" &&
        TREE_WRITE_TOOLS.has(endPayload.tool_name)
      ) {
        notifyConversationWorkspaceTree(conversationId);
      }
      return true;
    }
    // 工具执行阶段进度 (联网搜索前端展示优化): a running tool reports a coarse
    // EXECUTION phase (web_search → querying / queued / fallback). Transport-only
    // liveliness — NOT journaled; only stamps the live running tool step's phase.
    // M2：code_execute / test_run 的 phase=output + {stream,chunk} 另写入 live-only buffer。
    case "tool_use_progress": {
      const progressPayload = event.payload as ToolUseProgressPayload;
      if (progressPayload.phase === "output") {
        useToolOutputLiveStore
          .getState()
          .appendProgress(progressPayload, conversationId);
      }
      useConversationStore
        .getState()
        .setProcessToolPhase(progressPayload, conversationId);
      return true;
    }
    default:
      return false;
  }
}
