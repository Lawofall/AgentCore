// @vitest-environment jsdom
import type { ActiveNotice } from "@/services/notices";
import { useProductNoticesStore } from "@/stores/productNotices";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductNoticeBanner } from "../ProductNoticeBanner";

function makeBanner(overrides: Partial<ActiveNotice> = {}): ActiveNotice {
  return {
    id: "b1",
    title: "约 20:00 发版 · 请提前保存",
    body: "本次亮点：\n1. 移除低频通知页\n2. 横幅支持查看详情",
    severity: "high",
    surface: "banner",
    dismiss_policy: "once",
    cta_label: "检查更新",
    cta_url: "/more/about",
    published_at: "2026-12-08T00:00:00Z",
    dismissed: false,
    ...overrides,
  };
}

const dismissSpy = vi.fn(async () => undefined);

beforeEach(() => {
  dismissSpy.mockReset();
  useProductNoticesStore.setState({
    banner: null,
    modal: null,
    sessionSnoozed: [],
    loading: false,
    dismiss: dismissSpy,
  });
});

afterEach(() => {
  cleanup();
});

describe("ProductNoticeBanner · detail dialog", () => {
  it("opens a read-only detail dialog for banner body without dismissing", async () => {
    useProductNoticesStore.setState({ banner: makeBanner() });

    render(
      <MemoryRouter>
        <ProductNoticeBanner />
      </MemoryRouter>,
    );

    const detailBtn = screen.getByRole("button", { name: "查看详情" });
    fireEvent.click(detailBtn);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("约 20:00 发版 · 请提前保存")).toBeTruthy();
    expect(within(dialog).getByText(/横幅支持查看详情/)).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "检查更新" }),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "知道了" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(dismissSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("hides 查看详情 when banner body is blank", () => {
    useProductNoticesStore.setState({
      banner: makeBanner({ body: "   " }),
    });

    render(
      <MemoryRouter>
        <ProductNoticeBanner />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("button", { name: "查看详情" })).toBeNull();
  });
});
