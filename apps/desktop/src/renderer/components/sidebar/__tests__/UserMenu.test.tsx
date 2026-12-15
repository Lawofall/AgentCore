// @vitest-environment jsdom
import { useAuthStore } from "@/stores/auth";
import { useUserStore } from "@/stores/user";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserMenu } from "../UserMenu";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderMenu(collapsed: boolean, onDismiss?: () => void) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <LocationProbe />
      <Routes>
        <Route
          path="/"
          element={<UserMenu collapsed={collapsed} onDismiss={onDismiss} />}
        />
        <Route path="/more" element={<div>设置</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useUserStore.setState({
    profile: {
      displayName: "测试用户",
    } as ReturnType<typeof useUserStore.getState>["profile"],
  });
  useAuthStore.setState({
    user: {
      id: "u1",
      email: "tester@example.com",
      displayName: "测试用户",
      role: "user",
    } as ReturnType<typeof useAuthStore.getState>["user"],
  });
});

afterEach(() => {
  cleanup();
});

describe("UserMenu · 账户入口", () => {
  it.each([true, false])(
    "collapsed=%s 点击直接进入设置，且不再弹登出菜单",
    (collapsed) => {
      const onDismiss = vi.fn();
      renderMenu(collapsed, onDismiss);
      expect(Boolean(screen.queryByText("测试用户"))).toBe(!collapsed);

      fireEvent.click(screen.getByRole("button", { name: "打开设置" }));

      expect(screen.getByTestId("location").textContent).toBe("/more");
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("登出")).toBeNull();
    },
  );
});
