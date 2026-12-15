// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSidebarStore } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../Sidebar";

vi.mock("../UserMenu", () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}));

vi.mock("@/lib/capabilities", () => ({
  isWebClient: () => false,
}));

function renderSidebar() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <Sidebar />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useSidebarStore.setState({ collapsed: false });
  useUIStore.setState({ searchOpen: false, searchInitialQuery: "" });
});

afterEach(() => {
  cleanup();
});

describe("Sidebar · 折叠导航可达性", () => {
  it("折叠态主导航按钮带 aria-label", () => {
    useSidebarStore.setState({ collapsed: true });
    renderSidebar();

    expect(screen.getByRole("button", { name: "主 Agent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "事务列表" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "通知" })).toBeNull();
  });

  it("折叠态搜索假入口带 aria-label（桌面无顶栏搜索）", () => {
    useSidebarStore.setState({ collapsed: true });
    renderSidebar();

    expect(screen.getByRole("button", { name: "搜索或运行命令" })).toBeTruthy();
  });
});

describe("Sidebar · 桌面搜索假入口", () => {
  // isWebClient mocked false — desktop Electron path; search must live here, not TitleBar.
  it("展开态渲染搜索假入口并打开命令面板", () => {
    renderSidebar();

    const trigger = screen.getByRole("button", { name: /搜索或运行命令/ });
    fireEvent.click(trigger);
    expect(useUIStore.getState().searchOpen).toBe(true);
  });

  it("搜索假入口和主导航同在一个 nav 栈", () => {
    renderSidebar();

    const nav = screen.getByRole("navigation");
    expect(
      within(nav).getByRole("button", { name: /搜索或运行命令/ }),
    ).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "主 Agent" })).toBeTruthy();
  });

  it("搜索下方只剩主 Agent 与事务列表（文件 / 工具箱一级导航已退休）", () => {
    renderSidebar();

    const nav = screen.getByRole("navigation");
    const names = within(nav)
      .getAllByRole("button")
      .map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(names[1]).toBe("主 Agent");
    expect(names).not.toContain("文件");
    expect(names).not.toContain("工具箱");
  });
});
