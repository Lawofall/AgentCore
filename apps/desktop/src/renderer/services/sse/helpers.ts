import {
  getRuntime,
  lastAssistantProjectionId,
} from "@/stores/conversation";

/**
 * 单 Agent 回合的执行槽键 = 最新一条助手气泡的投影 id。
 *
 * 一个回合只有一条气泡、一份执行态，没有跨回合「生长图」要分流，所以不再看
 * 事件里的 `host_message_id` / `execution_id` 提示。
 */
export function execMessageId(conversationId: string): string | null {
  return lastAssistantProjectionId(getRuntime(conversationId).messages);
}

/**
 * Stamped server message id for assistants after the latest user message
 * (same turn). Walks newest-first so a stray unstamped tail does not hide the
 * durable host from an earlier pause in the same turn.
 */
export function sameTurnStampedServerId(conversationId: string): string | null {
  const messages = getRuntime(conversationId).messages;
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  for (let i = messages.length - 1; i > lastUserIdx; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.serverMessageId) return m.serverMessageId;
  }
  return null;
}

/**
 * Bind key for cold `*_required` upsert: same-turn stamped server id, else "".
 * Never pin pending to a client-only bubble id (ResumePrompt gate requires stamp).
 */
export function coldBindMessageId(conversationId: string): string {
  return sameTurnStampedServerId(conversationId) ?? "";
}
