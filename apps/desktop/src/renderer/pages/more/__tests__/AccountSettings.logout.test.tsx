// @vitest-environment jsdom
import { signOut } from "@/lib/signOut";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountSettings } from "../AccountSettings";

vi.mock("@/services/auth", () => ({
  changePassword: vi.fn(),
  deleteAccount: vi.fn(),
  updateProfile: vi.fn(),
}));

vi.mock("@/lib/signOut", () => ({
  signOut: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AccountSettings · 退出登录", () => {
  beforeEach(() => {
    vi.mocked(signOut).mockResolvedValue(undefined);
  });

  it("点击退出登录调用共用 signOut", async () => {
    render(<AccountSettings />);

    expect(screen.getByText("退出当前账号")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));

    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
  });
});
