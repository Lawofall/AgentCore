import type { MessageEndPayload, SSEEvent } from "@/types/events";
import { turnStatusFromFinish } from "@agentcore/protocol-fold-kit";
import { create } from "zustand";
import type {
  AttestedOutcome,
  ExecutionJournal,
  ExecutionRuntime,
  ExecutionStatus,
  UserInterjection,
} from "./types";
import { userInterjectionFromPayload } from "./userInterjection";

/**
 * Every mutator targets one assistant message's {@link ExecutionRuntime} by id.
 * SSE dispatch resolves the live turn's assistant message id and routes events
 * there; view interactions pass the message id of the bubble they belong to.
 */
interface ExecutionState {
  byId: Record<string, ExecutionRuntime>;

  /** Terminal / paused turnover: the turn's single lifecycle bit. */
  setStatus: (status: ExecutionStatus, messageId: string) => void;
  /** Stamp server-attested `message_end.outcome` onto the live / hydrated slot. */
  setAttestedOutcome: (
    outcome: AttestedOutcome | null,
    messageId: string,
  ) => void;
  /** Upsert a mid-flight user interjection (`user_interjection`, same id keeps latest). */
  upsertUserInterjection: (item: UserInterjection, messageId: string) => void;
  clearExecution: (messageId: string) => void;
  /**
   * Fold a persisted turn journal (`messages.runs`) into a message's slot.
   * Replayed through the same fold as the live stream: only the durable,
   * turn-level facts are rebuilt (status / interjections / attested outcome);
   * legacy multi-agent events (`run_plan` / `run_*` / `escalation_*`) are
   * skipped silently — old conversations stay readable, never crash.
   */
  hydrateFromJournal: (messageId: string, journal: ExecutionJournal) => void;
  /**
   * One-time migrate when `message_start` stamps `serverMessageId`: move the
   * execution slot from the client bubble id to the server turn id so pause and
   * resume share one key. Not a resume remount.
   */
  alignTurnKey: (fromId: string, toId: string) => void;
}

const EMPTY_EXEC: ExecutionRuntime = {
  status: "idle",
  userInterjections: [],
  attestedOutcome: null,
};

/** SSE 事件里已经没有任何执行态意义、但历史 journal 仍会带上的前缀。 */
function isLegacyExecutionEvent(type: string): boolean {
  return (
    type.startsWith("run_") ||
    type.startsWith("escalation_") ||
    type === "plan_revised" ||
    type === "batch_metrics" ||
    type === "delivery_status" ||
    type === "execution_detached" ||
    type === "execution_completed" ||
    type === "coordination_wait" ||
    type === "plan_review_required" ||
    type === "plan_review_resolved"
  );
}

/** Map a persisted turn's `finish_reason` to the terminal execution status.
 * SSOT: `@agentcore/protocol-fold-kit` (`turnStatusFromFinish`). */
function statusFromFinish(finishReason: string): ExecutionStatus {
  return turnStatusFromFinish(finishReason);
}

function parseOutcome(raw: unknown): AttestedOutcome | null {
  return raw === "ok" || raw === "partial" || raw === "paused" || raw === "error"
    ? raw
    : null;
}

function mergeInterjectionLists(
  dest: UserInterjection[],
  src: UserInterjection[],
): UserInterjection[] {
  if (src.length === 0) return dest;
  if (dest.length === 0) return src;
  const byId = new Map(dest.map((item) => [item.interjectionId, item]));
  for (const item of src) {
    if (!byId.has(item.interjectionId)) byId.set(item.interjectionId, item);
  }
  return [...byId.values()];
}

/**
 * The execution runtime of an assistant message, never undefined (empty
 * default). Use this for imperative reads (`getState`, tests); components
 * subscribe via `useExecutionStore((s) => s.byId[id])`.
 */
export function execRuntime(
  state: ExecutionState,
  messageId: string | null | undefined,
): ExecutionRuntime {
  return (messageId ? state.byId[messageId] : undefined) ?? EMPTY_EXEC;
}

/**
 * 侧栏「执行中」与气泡是否还在转：只有 `status=running` 一条判据。
 */
export function isConversationExecutionLive(
  runtime: ExecutionRuntime,
): boolean {
  return runtime.status === "running";
}

export const useExecutionStore = create<ExecutionState>((set, get) => {
  /** Patch one message's runtime slice, lazily created from empty. */
  const patchExec = (
    messageId: string,
    update: (cur: ExecutionRuntime) => Partial<ExecutionRuntime> | null,
  ) =>
    set((state) => {
      const cur = state.byId[messageId] ?? EMPTY_EXEC;
      const patch = update(cur);
      if (patch === null) return {};
      return { byId: { ...state.byId, [messageId]: { ...cur, ...patch } } };
    });

  return {
    byId: {},

    setStatus: (status, messageId) =>
      patchExec(messageId, (cur) =>
        cur.status === status ? null : { status },
      ),

    setAttestedOutcome: (outcome, messageId) =>
      patchExec(messageId, (cur) =>
        cur.attestedOutcome === outcome ? null : { attestedOutcome: outcome },
      ),

    upsertUserInterjection: (item, messageId) =>
      patchExec(messageId, (cur) => {
        const list = [...cur.userInterjections];
        const idx = list.findIndex(
          (x) => x.interjectionId === item.interjectionId,
        );
        if (idx < 0) list.push(item);
        else list[idx] = item;
        return { userInterjections: list };
      }),

    clearExecution: (messageId) =>
      patchExec(messageId, () => ({ ...EMPTY_EXEC })),

    hydrateFromJournal: (messageId, journal) => {
      const userInterjections: UserInterjection[] = [];
      const interjectionIndex = new Map<string, number>();
      let attestedOutcome: AttestedOutcome | null = null;
      let finished: ExecutionStatus | null = null;

      for (const event of journal.events as SSEEvent[]) {
        const type = event.type as string;
        if (type === "user_interjection") {
          const leaf = userInterjectionFromPayload(event.payload);
          if (!leaf) continue;
          const idx = interjectionIndex.get(leaf.interjectionId);
          if (idx === undefined) {
            interjectionIndex.set(leaf.interjectionId, userInterjections.length);
            userInterjections.push(leaf);
          } else {
            userInterjections[idx] = leaf;
          }
          continue;
        }
        if (type === "message_end") {
          attestedOutcome = parseOutcome(
            (event.payload as MessageEndPayload).outcome,
          );
          continue;
        }
        // 历史 journal 里的多 Agent 事实：静默跳过，不报错、不画图。
        if (isLegacyExecutionEvent(type)) continue;
      }

      finished =
        attestedOutcome === "paused"
          ? "paused"
          : statusFromFinish(journal.finishReason);

      const cur = get().byId[messageId] ?? EMPTY_EXEC;
      // 本地已收场（SSE 终态或上一次 hydrate）→ 只补缺，不回滚状态：
      // 一个更旧的 journal 不该把已经跑完的回合拉回 running。
      // 无槽（idle）与在跑都算未收场，journal 的终态可以直接落。
      const settled = cur.status !== "running" && cur.status !== "idle";
      set((state) => ({
        byId: {
          ...state.byId,
          [messageId]: {
            status: settled ? cur.status : finished,
            userInterjections:
              userInterjections.length > 0
                ? userInterjections
                : cur.userInterjections,
            attestedOutcome: attestedOutcome ?? cur.attestedOutcome,
          },
        },
      }));
    },

    alignTurnKey: (fromId, toId) =>
      set((state) => {
        if (!fromId || !toId || fromId === toId) return {};
        const from = state.byId[fromId];
        if (!from) return {};
        const to = state.byId[toId];
        const { [fromId]: _, ...rest } = state.byId;
        return {
          byId: {
            ...rest,
            [toId]: {
              ...(to ?? from),
              userInterjections: mergeInterjectionLists(
                to?.userInterjections ?? [],
                from.userInterjections,
              ),
              attestedOutcome: to?.attestedOutcome ?? from.attestedOutcome,
            },
          },
        };
      }),
  };
});
