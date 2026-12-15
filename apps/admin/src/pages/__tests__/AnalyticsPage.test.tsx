// @vitest-environment jsdom
/**
 * Render tests for the admin 成本 page.
 *
 * AnalyticsPage fetches usage summary + 会话复盘 drill-in. Health pulse lives on
 * 总览. These pin the cost render, BYOK framing, and replay / user drill-ins
 * with services + trend charts mocked.
 */

import { AnalyticsPage } from "@/pages/AnalyticsPage";
import {
  type AdminUsageSummary,
  type UsageWindow,
  fetchUsageSummary,
} from "@/services/adminUsage";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/adminUsage", () => ({
  fetchUsageSummary: vi.fn(),
}));
// Trend charts are not under test — stub them to keep the test on the page's own layout.
vi.mock("@/components/charts", () => ({
  CostTrendBars: () => <div data-testid="cost-trend" />,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function usageWindow(cnyTotal: number, requests: number): UsageWindow {
  return {
    cost: {
      cached: 0,
      cny_total: cnyTotal,
      currency: "CNY",
      input: 0,
      output: 0,
      total: 0,
      pricing_source: "curated",
    },
    usage: { cache_hit: 0, cache_miss: 0, input: 0, output: 0, reasoning: 0 },
    requests,
  };
}

function usageSummary(p?: Partial<AdminUsageSummary>): AdminUsageSummary {
  return {
    today: usageWindow(12.5, 3),
    month: usageWindow(88, 9),
    month_by_model: [],
    month_by_user: [
      {
        user_id: "u1",
        email: "alice@example.com",
        display_name: "Alice",
        cost_total: 1_000_000_000,
        turns: 5,
      },
    ],
    recent_daily_cost: [],
    ...p,
  };
}

/** Probe route so a navigate("/replay/:id") drill-in is asserted by rendered text. */
function ReplayProbe() {
  const { id } = useParams<{ id: string }>();
  return <div>复盘页 {id}</div>;
}

/** Same idea for the Top-spender drill-in into 用户详情. */
function UserProbe() {
  const { userId } = useParams<{ userId: string }>();
  return <div>用户页 {userId}</div>;
}

function renderAnalytics(initial = "/analytics/cost") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/analytics/cost" element={<AnalyticsPage />} />
        <Route path="/quota" element={<div>额度页</div>} />
        <Route path="/replay/:id" element={<ReplayProbe />} />
        <Route path="/users/:userId" element={<UserProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AnalyticsPage", () => {
  it("renders the 成本 lens: window totals + top spenders + trend", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    renderAnalytics("/analytics/cost");
    // Window labels carry a（UTC）suffix — the backend cuts these windows on UTC days.
    expect(await screen.findByText(/今日总成本/)).toBeTruthy();
    expect(screen.getByText(/本月总成本/)).toBeTruthy();
    expect(screen.getByText("¥12.50")).toBeTruthy(); // today cny_total = 12.5
    expect(screen.getByText("Alice")).toBeTruthy(); // top spender row
    expect(screen.getByTestId("cost-trend")).toBeTruthy();
    expect(fetchUsageSummary).toHaveBeenCalledTimes(1);
  });

  it("has no BYOK framing — billing mode is deploy-env only", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    renderAnalytics("/analytics/cost");
    await screen.findByText(/今日总成本/);
    expect(screen.queryByText(/BYOK/)).toBeNull();
  });

  it("no longer tabs to a 额度 room — the supply tabs are gone", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    renderAnalytics("/analytics/cost");
    await screen.findByText(/今日总成本/);
    expect(screen.queryByRole("link", { name: "额度" })).toBeNull();
  });

  it("opens 复盘 from the 会话 ID form", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    renderAnalytics("/analytics/cost");
    await screen.findByText(/今日总成本/);
    fireEvent.change(screen.getByPlaceholderText("会话 ID 复盘…"), {
      target: { value: "conv-42" },
    });
    fireEvent.click(screen.getByRole("button", { name: "复盘" }));
    expect(await screen.findByText(/复盘页 conv-42/)).toBeTruthy();
  });

  it("opens 用户详情 from a Top-spender row without a mouse", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    renderAnalytics("/analytics/cost");
    // 这些行一直是「看着能点、键盘够不着」——名字来自 TableRow 的 label。
    const row = await screen.findByRole("row", { name: /打开用户详情 Alice/ });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(await screen.findByText(/用户页 u1/)).toBeTruthy();
  });

  it("offers a retry when a lens fails to load", async () => {
    vi.mocked(fetchUsageSummary).mockRejectedValueOnce(new Error("down"));
    renderAnalytics("/analytics/cost");
    expect(await screen.findByText("发生未知错误")).toBeTruthy();

    vi.mocked(fetchUsageSummary).mockResolvedValue(usageSummary());
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(/今日总成本/)).toBeTruthy();
  });
});
