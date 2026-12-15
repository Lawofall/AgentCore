// @vitest-environment jsdom
/**
 * 设置密码 dialog, on the shared `Dialog`.
 *
 * The submit button lives in the dialog footer, outside the <form>, so the `form=`
 * association is what makes both Enter and the button take one path.
 */

import { SetPasswordDialog } from "@/components/SetPasswordDialog";
import { setUserPassword } from "@/services/adminUsers";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/adminUsers", () => ({
  setUserPassword: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SetPasswordDialog", () => {
  it("submits from the footer button even though it sits outside the form", async () => {
    vi.mocked(setUserPassword).mockResolvedValue(undefined as never);
    render(
      <SetPasswordDialog
        userId="u1"
        email="alice@example.com"
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/新密码（至少 8 位）/), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.click(screen.getByRole("button", { name: /确认设置/ }));

    await waitFor(() =>
      expect(setUserPassword).toHaveBeenCalledWith("u1", {
        new_password: "brand-new-pass",
      }),
    );
  });

  it("keeps the submit disabled while the two entries disagree", () => {
    render(
      <SetPasswordDialog
        userId="u1"
        email="alice@example.com"
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/新密码（至少 8 位）/), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "mismatch" },
    });

    expect(
      (screen.getByRole("button", { name: /确认设置/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText("两次输入的密码不一致")).toBeTruthy();
    expect(setUserPassword).not.toHaveBeenCalled();
  });
});