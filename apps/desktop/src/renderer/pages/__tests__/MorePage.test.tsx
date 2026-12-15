// @vitest-environment jsdom
/**
 * 设置二级导航：四组十项（账户 / 工作空间 / 连接 / 偏好），已移除独立工具箱。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { MorePage } from "../MorePage";

function renderNav() {
  return render(
    <MemoryRouter initialEntries={["/more/general"]}>
      <MorePage />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
});

describe("MorePage 导航分组", () => {
  it("groups wide settings into 账户 / 工作空间 / 连接 / 偏好", () => {
    const { container } = renderNav();
    const groups = Array.from(container.querySelectorAll("nav h2")).map(
      (h) => h.textContent,
    );
    expect(groups).toEqual(["账户", "工作空间", "连接", "偏好"]);
    expect(container.querySelectorAll("nav a")).toHaveLength(10);
    expect(
      screen.getByRole("link", { name: "共享记忆" }).getAttribute("href"),
    ).toBe("/more/knowledge");
    expect(
      screen.getByRole("link", { name: "环境信封" }).getAttribute("href"),
    ).toBe("/more/envelope");
    expect(
      screen.getByRole("link", { name: "模型与服务商" }).getAttribute("href"),
    ).toBe("/more/models");
    expect(
      screen.getByRole("link", { name: "联网搜索" }).getAttribute("href"),
    ).toBe("/more/search");
    expect(
      screen.getByRole("link", { name: "MCP 服务" }).getAttribute("href"),
    ).toBe("/more/mcp");
  });

  it("keeps balanced item counts across the four groups", () => {
    const { container } = renderNav();
    const counts = Array.from(
      container.querySelectorAll("nav > div > div"),
    ).map((group) => group.querySelectorAll("a").length);
    expect(counts).toEqual([2, 2, 3, 3]);
  });

  it("points 账户 at 用量 and 偏好 at 通用 / 快捷键 / 关于", () => {
    renderNav();
    expect(
      screen.getByRole("link", { name: "用量" }).getAttribute("href"),
    ).toBe("/more/usage");
    expect(
      screen.getByRole("link", { name: "通用" }).getAttribute("href"),
    ).toBe("/more/general");
    expect(
      screen.getByRole("link", { name: "快捷键" }).getAttribute("href"),
    ).toBe("/more/shortcuts");
    expect(
      screen.getByRole("link", { name: "关于" }).getAttribute("href"),
    ).toBe("/more/about");
  });
});
