// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../Sidebar";

vi.mock("../UserMenu", () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}));

vi.mock("@/lib/capabilities", () => ({
  isWebClient: () => false,
}));

function renderOverlay(onDismiss = vi.fn()) {
  return {
    onDismiss,
    ...render(
      <MemoryRouter>
        <TooltipProvider>
          <Sidebar overlay onDismiss={onDismiss} />
        </TooltipProvider>
      </MemoryRouter>,
    ),
  };
}

afterEach(() => {
  cleanup();
});

describe("Sidebar · overlay", () => {
  it("reuses desktop chrome without first-level nav and closes from the header", () => {
    const { onDismiss } = renderOverlay();

    expect(screen.getByRole("dialog", { name: "侧栏" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "主 Agent" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "通知" })).toBeNull();
    // 一级导航（文件 / 工具箱）已退休：窄屏侧栏只剩搜索 + 主 Agent + 事务列表。
    expect(screen.queryByRole("button", { name: "文件" })).toBeNull();
    expect(screen.queryByRole("button", { name: "工具箱" })).toBeNull();
    expect(screen.queryByRole("button", { name: "折叠侧栏" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "关闭侧栏" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
