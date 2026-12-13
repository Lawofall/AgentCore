// @vitest-environment jsdom
/**
 * 用量页只报「已用」，不报「还剩」：本月/今日两行、趋势、明细、活动表。
 */
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  type UsageSummary,
  getUsageActivity,
  getUsageSummary,
} from "@/services/usage";
import { useUsageStore } from "@/stores/usage";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/services/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/usage")>()),
  getUsageSummary: vi.fn(),
  getUsageActivity: vi.fn(),
}));

import { UsageSettings } from "../UsageSettings";

const mockGet = vi.mocked(getUsageSummary);
const mockActivity = vi.mocked(getUsageActivity);

const EMPTY_ACTIVITY = {
  data: [],
  total: 0,
  usage: {
    input: 0,
    output: 0,
    reasoning: 0,
    cache_hit: 0,
    cache_miss: 0,
  },
  cost: {
    input: 0,
    cached: 0,
    output: 0,
    total: 0,
    currency: "CNY" as const,
    cny_total: 0,
    pricing_source: "curated" as const,
  },
  estimated_cost: null,
  page: 1,
  page_size: 20,
  window: "month" as const,
  model: null,
};

function usageBd(input = 0, output = 0, cacheHit = 0, cacheMiss = 0) {
  return {
    input,
    output,
    reasoning: 0,
    cache_hit: cacheHit,
    cache_miss: cacheMiss,
  };
}

function costBd(total = 0) {
  return {
    input: 0,
    cached: 0,
    output: 0,
    total,
    currency: "CNY" as const,
    cny_total: 0,
    pricing_source: "curated" as const,
  };
}

function makeSummary(
  over: {
    monthCost?: number;
    dayCost?: number;
    dayTokens?: number;
    dayRequests?: number;
    cacheHit?: number;
    cacheMiss?: number;
    billingMode?: UsageSummary["billing_mode"];
  } = {},
): UsageSummary {
  const monthCost = over.monthCost ?? 1_000_000_000;
  const input = over.dayTokens ?? 100;
  return {
    today: {
      usage: usageBd(input, 0, over.cacheHit ?? 0, over.cacheMiss ?? 0),
      cost: costBd(over.dayCost ?? 0),
      requests: over.dayRequests ?? 1,
    },
    month: {
      usage: usageBd(),
      cost: costBd(monthCost),
      requests: 1,
    },
    recent_daily_cost: [],
    month_by_model: [],
    billing_mode: over.billingMode ?? "platform",
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <UsageSettings />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockGet.mockReset();
  mockActivity.mockReset();
  mockActivity.mockResolvedValue(EMPTY_ACTIVITY);
  useUsageStore.setState({
    summary: null,
    loading: false,
    error: null,
    messageCosts: {},
  });
});

afterEach(() => {
  cleanup();
});

describe("UsageSettings 本月与今日已用", () => {
  it("shows the month and today as plain spend rows, with no 还剩 anywhere", async () => {
    mockGet.mockResolvedValue(
      makeSummary({ monthCost: 8_000_000_000, dayCost: 2_000_000_000 }),
    );
    renderPage();

    expect(await screen.findByText("本月已用")).toBeTruthy();
    expect(screen.getByText("8.00 积分")).toBeTruthy();
    expect(screen.getByText("今日已用")).toBeTruthy();
    expect(screen.getByText("2.00 积分")).toBeTruthy();
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByText(/还剩/)).toBeNull();
    expect(screen.queryByText(/接近/)).toBeNull();
  });

  it("frames BYOK with the 自带 Key note instead of spend rows", async () => {
    mockGet.mockResolvedValue(makeSummary({ billingMode: "byok" }));
    renderPage();

    expect(await screen.findByText(/当前为「自带 Key」模式/)).toBeTruthy();
    expect(screen.queryByText("本月已用")).toBeNull();
  });

  it("refresh failure banner stays muted, not destructive", async () => {
    useUsageStore.setState({
      summary: makeSummary(),
      loading: false,
      error: null,
      messageCosts: {},
    });
    mockGet.mockRejectedValue(new Error("offline"));
    renderPage();

    const msg = await screen.findByText("用量加载失败，请重试");
    expect(msg.className).toContain("text-muted-foreground");
    expect(msg.className).not.toContain("destructive");
    expect(msg.parentElement?.className).toContain("bg-muted/40");
    expect(msg.parentElement?.className).not.toContain("destructive");
  });
});

describe("UsageSettings 明细", () => {
  it("surfaces 今日缓存 only when billing treats hits as misses", async () => {
    mockGet.mockResolvedValue(makeSummary({ dayTokens: 100, cacheMiss: 100 }));
    renderPage();

    await screen.findByText("本月已用");
    expect(screen.getByText("今日缓存")).toBeTruthy();
    expect(screen.getByText(/按未命中计价/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "今日" })).toBeNull();
    expect(screen.queryByText("今日成本")).toBeNull();
    expect(screen.queryByText("请求数")).toBeNull();
  });

  it("lists 本月 tokens for BYOK", async () => {
    mockGet.mockResolvedValue(makeSummary({ billingMode: "byok" }));
    renderPage();

    expect(await screen.findByText("本月 tokens")).toBeTruthy();
  });

  it("shows cache hit rate on the activity summary when there was a hit", async () => {
    mockGet.mockResolvedValue(makeSummary());
    mockActivity.mockResolvedValue({
      ...EMPTY_ACTIVITY,
      total: 0,
      usage: usageBd(50, 10, 20, 30),
      cost: costBd(2_000_000_000),
    });
    renderPage();

    await screen.findByText(/2.00 积分/);
    expect(screen.getByText(/↓ 50 ↑ 10 · 命中 40%/)).toBeTruthy();
    expect(screen.queryByText(/条/)).toBeNull();
    expect(screen.queryByText(/↓ 100 ↑ 0/)).toBeNull();
    expect(screen.queryByText("今日缓存命中率")).toBeNull();
    expect(screen.queryByRole("heading", { name: "今日" })).toBeNull();
  });
});

const TREND_WEEK: UsageSummary["recent_daily_cost"] = [
  { date: "2026-09-10", cost_total: 0 },
  { date: "2026-09-11", cost_total: 1_000_000_000 },
  { date: "2026-09-12", cost_total: 2_000_000_000 },
  { date: "2026-09-13", cost_total: 0 },
  { date: "2026-09-14", cost_total: 500_000_000 },
  { date: "2026-09-15", cost_total: 1_500_000_000 },
  { date: "2026-09-16", cost_total: 800_000_000 },
];

describe("UsageSettings 近 30 日趋势", () => {
  it("draws a line, restates every day including zeros, and skips a bar stub", async () => {
    mockGet.mockResolvedValue({
      ...makeSummary(),
      recent_daily_cost: TREND_WEEK,
    });
    renderPage();

    await screen.findByText("近 30 日成本");
    expect(screen.getByText("合计 5.80 积分")).toBeTruthy();
    expect(screen.getByTestId("cost-trend-line")).toBeTruthy();
    expect(screen.getAllByTestId("cost-trend-dot")).toHaveLength(7);
    expect(screen.queryByTestId("cost-bar")).toBeNull();

    const table = screen.getByRole("table", { name: "近 30 日每日成本" });
    expect(within(table).getByText("2026-09-10")).toBeTruthy();
    expect(within(table).getByText("2026-09-12")).toBeTruthy();
    expect(within(table).getByText("2.00 积分")).toBeTruthy();
    expect(within(table).getAllByText("—")).toHaveLength(2);
  });

  it("hides the trend when every day is zero", async () => {
    mockGet.mockResolvedValue({
      ...makeSummary(),
      recent_daily_cost: TREND_WEEK.map((p) => ({ ...p, cost_total: 0 })),
    });
    renderPage();

    await screen.findByText("本月已用");
    expect(screen.queryByText("近 30 日成本")).toBeNull();
    expect(screen.queryByTestId("cost-trend-line")).toBeNull();
  });

  it("keeps the trend in BYOK — spend is still observable there", async () => {
    mockGet.mockResolvedValue({
      ...makeSummary({ billingMode: "byok" }),
      recent_daily_cost: TREND_WEEK,
    });
    renderPage();

    await screen.findByText(/当前为「自带 Key」模式/);
    expect(screen.getByText("近 30 日成本")).toBeTruthy();
  });
});

describe("UsageSettings 按模型与活动", () => {
  beforeAll(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.scrollIntoView ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
  });

  it("lists this month without a window switch", async () => {
    mockGet.mockResolvedValue(makeSummary());
    renderPage();

    await waitFor(() => {
      expect(mockActivity).toHaveBeenCalledWith(
        expect.objectContaining({ window: "month", page: 1 }),
      );
    });
    expect(screen.queryByRole("tab", { name: "今" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "7 日" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "本月" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "今日" })).toBeNull();
  });

  it("filters activity from the model column", async () => {
    mockGet.mockResolvedValue({
      ...makeSummary(),
      month_by_model: [
        {
          model: "deepseek-v4-pro",
          calls: 3,
          tokens_total: 12000,
          cost_total: 2_400_000_000,
          cost_estimated_total: 0,
        },
      ],
    });
    renderPage();

    const trigger = await screen.findByRole("button", { name: "按模型筛选" });
    expect(screen.queryByText("本月按模型")).toBeNull();
    await waitFor(() => expect(mockActivity).toHaveBeenCalled());
    mockActivity.mockClear();

    fireEvent.pointerDown(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /deepseek-v4-pro/ }));
    await waitFor(() => {
      expect(mockActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          model: "deepseek-v4-pro",
          page: 1,
          window: "month",
        }),
      );
    });

    mockActivity.mockClear();
    fireEvent.pointerDown(screen.getByRole("button", { name: "按模型筛选" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /全部/ }));
    await waitFor(() => {
      expect(mockActivity).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, window: "month" }),
      );
    });
    expect(mockActivity.mock.calls.at(-1)?.[0].model).toBeUndefined();
  });

  it("opens a conversation from the activity list", async () => {
    mockGet.mockResolvedValue(makeSummary());
    mockActivity.mockResolvedValue({
      ...EMPTY_ACTIVITY,
      total: 1,
      data: [
        {
          conversation_id: "conv-1",
          kind: "conversation",
          title: "调研竞品",
          deleted: false,
          models: ["deepseek-v4-pro"],
          usage: usageBd(6184, 4716, 2976, 3208),
          cost: costBd(15_000_000),
          estimated_cost: null,
          last_at: "2026-10-19T03:04:00Z",
          turns: 1,
        },
      ],
    });
    renderPage();

    const row = await screen.findByRole("link", { name: /调研竞品/ });
    expect(row.getAttribute("href")).toBe("/conversations/conv-1");
    expect(screen.getByText("最近活动")).toBeTruthy();
    const table = screen.getByRole("table", { name: "最近活动" });
    expect(
      within(table).getByRole("columnheader", { name: "对话" }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: "模型" }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: "TOKEN" }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: "费用" }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: "时间" }),
    ).toBeTruthy();
    expect(within(table).getByText("deepseek-v4-pro")).toBeTruthy();
    expect(within(table).getByText("↓ 6.2k ↑ 4.7k · 命中 48%")).toBeTruthy();
    expect(screen.getByText("第 1–1 条 · 共 1 条")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  });

  it("does not link account-level AI 改写", async () => {
    mockGet.mockResolvedValue(makeSummary());
    mockActivity.mockResolvedValue({
      ...EMPTY_ACTIVITY,
      total: 1,
      data: [
        {
          conversation_id: null,
          kind: "assist",
          title: "AI 改写",
          deleted: false,
          models: ["deepseek-v4-flash"],
          usage: usageBd(20, 10),
          cost: costBd(1_000_000),
          estimated_cost: null,
          last_at: "2026-10-19T03:04:00Z",
          turns: 0,
        },
      ],
    });
    renderPage();

    await screen.findByText("AI 改写");
    expect(screen.queryByRole("link", { name: /AI 改写/ })).toBeNull();
  });

  it("replaces the activity page instead of appending", async () => {
    mockGet.mockResolvedValue(makeSummary());
    mockActivity.mockResolvedValue({
      ...EMPTY_ACTIVITY,
      total: 21,
      page: 1,
      page_size: 20,
      data: [
        {
          conversation_id: "conv-1",
          kind: "conversation",
          title: "第一页",
          deleted: false,
          models: ["deepseek-v4-pro"],
          usage: usageBd(10, 4),
          cost: costBd(15_000_000),
          estimated_cost: null,
          last_at: "2026-10-19T03:04:00Z",
          turns: 1,
        },
      ],
    });
    renderPage();

    await screen.findByText("第一页");
    expect(screen.getByText("第 1–20 条 · 共 21 条")).toBeTruthy();
    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(screen.queryByText("加载更多")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "上一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    mockActivity.mockResolvedValue({
      ...EMPTY_ACTIVITY,
      total: 21,
      page: 2,
      page_size: 20,
      data: [
        {
          conversation_id: "conv-2",
          kind: "conversation",
          title: "第二页",
          deleted: false,
          models: ["deepseek-v4-flash"],
          usage: usageBd(8, 3),
          cost: costBd(9_000_000),
          estimated_cost: null,
          last_at: "2026-10-18T03:04:00Z",
          turns: 1,
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));

    await screen.findByText("第二页");
    expect(screen.queryByText("第一页")).toBeNull();
    expect(mockActivity).toHaveBeenCalledWith(
      expect.objectContaining({ window: "month", page: 2 }),
    );
    expect(screen.getByText("第 21–21 条 · 共 21 条")).toBeTruthy();
    expect(screen.getByText("2 / 2")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "下一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
