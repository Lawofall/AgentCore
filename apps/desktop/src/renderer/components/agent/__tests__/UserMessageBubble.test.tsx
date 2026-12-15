// @vitest-environment jsdom
import type { AgentMessage } from "@/services/agents";
import { fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { UserMessageBubble } from "../UserMessageBubble";

function userMessage(overrides: Partial<AgentMessage> = {}): AgentMessage {
  return {
    id: "u1",
    agent_id: "ag_1",
    role: "user",
    source: "user",
    status: "completed",
    content: "帮我看看这份合同",
    attachments: [],
    reasoning: null,
    tool_steps: [],
    pending_interaction: null,
    usage: null,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function setup(
  overrides: Partial<Parameters<typeof UserMessageBubble>[0]> = {},
) {
  const onResend = vi.fn(async () => true);
  const props = {
    message: userMessage(),
    trailingCount: 0,
    canRewind: true,
    sendOnEnter: true,
    onResend,
    ...overrides,
  };
  const view = render(<UserMessageBubble {...props} />);
  return { ...view, onResend, props };
}

describe("UserMessageBubble", () => {
  it("展示原文，并把编辑入口放在悬停条里", () => {
    setup();
    expect(screen.getByText("帮我看看这份合同")).toBeTruthy();
    expect(screen.getByRole("button", { name: /编辑/ })).toBeTruthy();
  });

  it("点编辑就地展开，原文与附件带出来", () => {
    setup({
      message: userMessage({
        content: "第一句",
        attachments: [{ name: "合同.pdf", path: "/w/合同.pdf" }],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    const textarea = screen.getByLabelText("编辑消息") as HTMLTextAreaElement;
    expect(textarea.value).toBe("第一句");
    expect(screen.getByText("合同.pdf")).toBeTruthy();
  });

  it("Esc 退出编辑态，且不触发重发", () => {
    const { onResend } = setup();
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    fireEvent.keyDown(screen.getByLabelText("编辑消息"), { key: "Escape" });
    expect(screen.queryByLabelText("编辑消息")).toBeNull();
    expect(onResend).not.toHaveBeenCalled();
  });

  it("后面还有消息时先确认：确认条出现，重发一次都不发", async () => {
    const { onResend } = setup({ trailingCount: 2 });
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    const textarea = screen.getByLabelText("编辑消息");
    fireEvent.change(textarea, { target: { value: "改一句" } });
    fireEvent.click(screen.getByRole("button", { name: "重发" }));

    expect(onResend).not.toHaveBeenCalled();
    expect(screen.getByText(/重发会作废后面 2 条消息/)).toBeTruthy();
    // 确认条必须承认不可逆的边界
    expect(
      screen.getByText(/已写入的文件、已跑的命令、已派的 Agent/),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认重发" }));
    });
    expect(onResend).toHaveBeenCalledWith("改一句", []);
  });

  it("后面没有消息就直接重发，成功后收起编辑态", async () => {
    const { onResend } = setup();
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    fireEvent.change(screen.getByLabelText("编辑消息"), {
      target: { value: "换个说法" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重发" }));
    });

    expect(onResend).toHaveBeenCalledWith("换个说法", []);
    expect(screen.queryByLabelText("编辑消息")).toBeNull();
  });

  it("重发失败时保留编辑态，草稿不丢", async () => {
    const onResend = vi.fn(async () => false);
    setup({ onResend });
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    fireEvent.change(screen.getByLabelText("编辑消息"), {
      target: { value: "还要再改" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重发" }));
    });

    expect(onResend).toHaveBeenCalled();
    const textarea = screen.getByLabelText("编辑消息") as HTMLTextAreaElement;
    expect(textarea.value).toBe("还要再改");
  });

  it("运行中禁用编辑，并把原因写在 title 上", () => {
    setup({
      canRewind: false,
      blockedReason: "这个 Agent 正在执行，先停止再改",
    });
    const edit = screen.getByRole("button", {
      name: /编辑/,
    }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.title).toBe("这个 Agent 正在执行，先停止再改");
  });

  it("空内容不能重发", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    fireEvent.change(screen.getByLabelText("编辑消息"), {
      target: { value: "   " },
    });
    const resend = screen.getByRole("button", {
      name: "重发",
    }) as HTMLButtonElement;
    expect(resend.disabled).toBe(true);
  });
});
