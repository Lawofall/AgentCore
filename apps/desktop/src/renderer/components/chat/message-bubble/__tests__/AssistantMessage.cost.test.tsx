// @vitest-environment jsdom
/**
 * 主回复末尾费用：团队图与单聊同口径；具名恢复关 footer 时费用行仍可见。
 */
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatMessageTime } from "@/lib/format";
import { completedAtIso } from "@/lib/runningElapsed";
import type { Message } from "@/stores/conversation";
import type { CostBreakdown, TurnCost } from "@/services/usage";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const execById = vi.hoisted(() => ({
  value: {} as Record<string, { status: string }>,
}));
const messageCosts = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock("@/stores/conversation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/stores/conversation")>();
  return {
    ...actual,
    useConversationStore: (
      sel: (s: {
        currentConversationId: string | null;
        switchConversation: (id: string) => void;
      }) => unknown,
    ) =>
      sel({
        currentConversationId: "conv-1",
        switchConversation: vi.fn(),
      }),
    getActiveRuntime: () => ({ messages: [] }),
    assistantProjectionId: (m: { id: string }) => m.id,
  };
});

vi.mock("@/stores/usage", () => ({
  useUsageStore: (
    sel: (s: {
      loadMessageCost: () => void;
      messageCosts: Record<string, unknown>;
    }) => unknown,
  ) =>
    sel({
      loadMessageCost: () => {},
      messageCosts: messageCosts.value,
    }),
}));

vi.mock("@/stores/execution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/stores/execution")>();
  return {
    ...actual,
    useExecutionStore: (
      sel: (s: { byId: Record<string, { status: string }> }) => unknown,
    ) => sel({ byId: execById.value }),
  };
});

vi.mock("@/stores/interactions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/stores/interactions")>();
  return {
    ...actual,
    useMessageInteractionCards: () => ({
      checkpoints: [],
    }),
  };
});

vi.mock("@/services/turns", () => ({
  runRegenerate: vi.fn(),
}));

vi.mock("@/hooks/useConversations", () => ({
  useDuplicateConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/components/chat/Markdown", () => ({
  Markdown: ({ content }: { content: string }) => <div>{content}</div>,
}));

import { AssistantMessage } from "../AssistantMessage";

function settledMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "asst-1",
    role: "assistant",
    content: "已完成的回复",
    createdAt: "2026-08-05T00:00:00Z",
    isStreaming: false,
    ...overrides,
  };
}

function renderBubble(message: Message) {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <AssistantMessage message={message} />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

/** 结算回落快照（GET /messages/{id}/cost）：BYOK ¥ 只在这条路上。 */
function turnCost(
  cost: CostBreakdown,
  estimated?: CostBreakdown,
): TurnCost {
  return {
    message_id: "asst-1",
    agents: [],
    rounds: 1,
    cost,
    ...(estimated ? { estimated_cost: estimated } : {}),
    usage: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache_hit: 0,
      cache_miss: 0,
    },
  };
}

function nanoCost(
  total: number,
  extra: Partial<CostBreakdown> = {},
): CostBreakdown {
  return {
    input: 0,
    cached: 0,
    output: 0,
    total,
    cny_total: total / 1e9,
    currency: "CNY",
    pricing_source: "curated",
    ...extra,
  };
}

afterEach(() => {
  cleanup();
  execById.value = {};
  messageCosts.value = {};
});

describe("AssistantMessage turn cost at bubble end", () => {
  it("单聊：message.cost 与整轮用时展示在 footer 末尾", () => {
    renderBubble(
      settledMessage({
        cost: nanoCost(5_000_000_000),
        durationMs: 12_000,
      }),
    );
    expect(screen.getByText("5.00 积分")).toBeTruthy();
    expect(screen.getByText("12s")).toBeTruthy();
    expect(screen.queryByText(/用时/)).toBeNull();
    expect(screen.getByRole("button", { name: "复制" })).toBeTruthy();
  });

  it("气泡脚时刻是完成时间，不是开跑 createdAt", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T12:00:00Z"));
    const createdAt = "2026-08-05T00:00:00Z";
    const durationMs = 90_000;
    renderBubble(
      settledMessage({
        createdAt,
        durationMs,
        cost: nanoCost(5_000_000_000),
      }),
    );
    expect(
      screen.getByText(
        formatMessageTime(completedAtIso(createdAt, durationMs)),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(formatMessageTime(createdAt))).toBeNull();
    vi.useRealTimers();
  });

  it("BYOK 产品价目：费用位出 ¥", () => {
    messageCosts.value = {
      "asst-1": turnCost(nanoCost(0), nanoCost(3_000_000_000)),
    };
    renderBubble(settledMessage());
    expect(screen.getByText("¥3.00")).toBeTruthy();
    expect(screen.queryByText("3.00 积分")).toBeNull();
  });

  it("混合平台 + BYOK：脚上拆开积分与 ¥", () => {
    messageCosts.value = {
      "asst-1": turnCost(
        nanoCost(8_000_000_000),
        nanoCost(3_000_000_000),
      ),
    };
    renderBubble(settledMessage());
    expect(screen.getByText("5.00 积分 · ¥3.00")).toBeTruthy();
  });

  it("遗留美元估算：费用位出 ≈$", () => {
    messageCosts.value = {
      "asst-1": turnCost(
        nanoCost(0, { currency: "USD" }),
        nanoCost(3_000_000_000, { currency: "USD" }),
      ),
    };
    renderBubble(settledMessage());
    expect(screen.getByText("≈$3.00")).toBeTruthy();
  });

  it("回合未关门：脚上是已入账累计，标至今", () => {
    renderBubble(
      settledMessage({
        content: "先写到这里",
        isStreaming: true,
        accruedCost: nanoCost(8_000_000_000),
      }),
    );
    expect(screen.getByText("8.00 积分 至今")).toBeTruthy();
    expect(screen.queryByText("12s")).toBeNull();
  });

  it("无价目：不展示未计价，气泡脚仍出整轮用时", () => {
    renderBubble(
      settledMessage({
        content: "BYOK 回合",
        durationMs: 57_000,
        cost: nanoCost(0, { pricing_source: "unpriced" }),
      }),
    );
    expect(screen.queryByText("未计价")).toBeNull();
    expect(screen.getByText("57s")).toBeTruthy();
  });

  it("具名恢复关 footer 时费用行仍在主回复末尾", () => {
    renderBubble(
      settledMessage({
        content: "已产出部分正文",
        finishReason: "error",
        cost: nanoCost(4_000_000_000),
        error: {
          code: "LLM_KEY_INVALID",
          message:
            "平台模型暂时不可用（上游鉴权失败）。请改用自己的 API Key，或联系管理员。",
          context: { credential_source: "platform" },
        },
      }),
    );
    expect(screen.getByText("4.00 积分")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重新生成" })).toBeNull();
    expect(screen.getByRole("button", { name: "复制" })).toBeTruthy();
  });

  it("轮次不在气泡脚，只在用量弹出层", async () => {
    renderBubble(
      settledMessage({
        rounds: 3,
        cost: nanoCost(5_000_000_000),
        usage: {
          input: 100,
          output: 50,
          reasoning: 0,
          cache_hit: 0,
          cache_miss: 0,
        },
      }),
    );
    expect(screen.getByText("5.00 积分")).toBeTruthy();
    expect(screen.queryByText("3 轮")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "用量" }));
    expect(await screen.findByText("ReAct 轮次")).toBeTruthy();
    expect(screen.getByText("3 轮")).toBeTruthy();
  });
});
