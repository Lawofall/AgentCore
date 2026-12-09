import { isUndismissedRecoverable } from "@/lib/turnRecoverable";
import { assistantProjectionId, getRuntime } from "@/stores/conversation";
import { execRuntime, useExecutionStore } from "@/stores/execution";
import { useRecoveryDismissedStore } from "@/stores/recoveryDismissed";

/**
 * Implicit「忽略」when the user starts a new turn: latch a session UI flag so
 * 救火 chips / dock firefighting hide. The turn's own state stays as-is — the
 * bubble keeps telling the truth about what happened.
 */
export function dismissRecoverableHints(conversationId: string): void {
  const messages = getRuntime(conversationId).messages;
  const execStore = useExecutionStore.getState();
  const dismissed = useRecoveryDismissedStore.getState();

  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const messageId = assistantProjectionId(m);
    const rt = execRuntime(execStore, messageId);
    // Skip already-latched ids (idempotent) and non-recoverable turns.
    if (!isUndismissedRecoverable(messageId, rt.status)) continue;
    dismissed.markDismissed(messageId);
  }
}
