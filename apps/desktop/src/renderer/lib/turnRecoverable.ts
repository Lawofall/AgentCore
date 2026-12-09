import type { ExecutionStatus } from "@/stores/execution";
import { useRecoveryDismissedStore } from "@/stores/recoveryDismissed";

/** Whether a turn has terminal trouble the boss can 救火 — failed / cancelled. */
export function isTurnRecoverable(
  status: ExecutionStatus | null | undefined,
): boolean {
  return status === "failed" || status === "cancelled";
}

/**
 * Display-facing: recoverable AND not session-dismissed for this assistant
 * projection id. Pass `dismissed` from a zustand subscription when the caller
 * must re-render on ignore; omit to read the current store snapshot.
 */
export function isUndismissedRecoverable(
  messageId: string,
  status: ExecutionStatus | null | undefined,
  dismissed?: ReadonlySet<string>,
): boolean {
  if (!isTurnRecoverable(status)) return false;
  const ignored = dismissed ?? useRecoveryDismissedStore.getState().dismissed;
  return !ignored.has(messageId);
}

/** Reactive: 救火 hint visible for this projection until the boss dismisses it. */
export function useIsUndismissedRecoverable(
  messageId: string | null | undefined,
  status: ExecutionStatus | null | undefined,
): boolean {
  const dismissed = useRecoveryDismissedStore((s) =>
    messageId ? s.dismissed.has(messageId) : false,
  );
  return isTurnRecoverable(status) && !dismissed;
}
