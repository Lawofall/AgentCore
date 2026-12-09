import { beforeEach, describe, expect, it, vi } from "vitest";

const execStatus = vi.hoisted(() => ({ value: "failed" as string }));
const clearExecution = vi.fn();
const markDismissed = vi.fn();

vi.mock("@/stores/conversation", () => ({
  assistantProjectionId: (m: { id: string }) => m.id,
  getRuntime: () => ({
    messages: [
      {
        id: "u1",
        role: "user",
        content: "q",
        createdAt: "",
        isStreaming: false,
      },
      {
        id: "a1",
        role: "assistant",
        content: "a",
        createdAt: "",
        isStreaming: false,
      },
    ],
  }),
}));

vi.mock("@/stores/execution", () => ({
  execRuntime: () => ({
    status: execStatus.value,
    userInterjections: [],
    attestedOutcome: null,
  }),
  useExecutionStore: {
    getState: () => ({ clearExecution }),
  },
}));

vi.mock("@/stores/recoveryDismissed", () => ({
  useRecoveryDismissedStore: {
    getState: () => ({
      dismissed: new Set<string>(),
      markDismissed,
      isDismissed: () => false,
      reset: () => {},
    }),
  },
}));

describe("dismissRecoverableHints", () => {
  beforeEach(() => {
    execStatus.value = "failed";
    clearExecution.mockClear();
    markDismissed.mockClear();
  });

  it("latches UI dismiss without clearing the turn's own state", async () => {
    const { dismissRecoverableHints } = await import(
      "../turns/dismissRecovery"
    );
    dismissRecoverableHints("conv-1");
    expect(markDismissed).toHaveBeenCalledWith("a1");
    // 气泡照旧说实话：忽略只是收起「救火」，不是把回合抹掉。
    expect(clearExecution).not.toHaveBeenCalled();
  });

  it("skips non-recoverable executions", async () => {
    execStatus.value = "completed";
    const { dismissRecoverableHints } = await import(
      "../turns/dismissRecovery"
    );
    dismissRecoverableHints("conv-1");
    expect(markDismissed).not.toHaveBeenCalled();
    expect(clearExecution).not.toHaveBeenCalled();
  });
});
