// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Composer, type ComposerProps } from "../Composer";

const listWorkspace = vi.fn(async (_path = "") => ({
  root: "/workspace",
  rel_path: "",
  entries: [
    {
      name: "合同.pdf",
      rel_path: "legal/合同.pdf",
      abs_path: "/workspace/legal/合同.pdf",
      is_dir: false,
      size_bytes: 10,
      mtime: 9,
    },
    {
      name: "报价单.xlsx",
      rel_path: "legal/报价单.xlsx",
      abs_path: "/workspace/legal/报价单.xlsx",
      is_dir: false,
      size_bytes: 10,
      mtime: 8,
    },
  ],
}));

vi.mock("@/services/agents", () => ({
  agentsApi: {
    listWorkspace: (path = "") => listWorkspace(path),
    uploadAttachment: vi.fn(),
  },
}));

function setup(overrides: Partial<ComposerProps> = {}) {
  const props: ComposerProps = {
    draft: "",
    attachments: [],
    isRunning: false,
    sending: false,
    queuedCount: 0,
    sendOnEnter: true,
    placeholder: "输入消息…",
    onDraftChange: vi.fn(),
    onAddAttachment: vi.fn(),
    onRemoveAttachment: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
  render(<Composer {...props} />);
  return props;
}

describe("Composer", () => {
  it("空草稿时发送按钮禁用", () => {
    setup();
    const send = screen.getByRole("button", {
      name: "发送",
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
  });

  it("有草稿时点发送回调一次", () => {
    const props = setup({ draft: "拆一下这份合同" });
    const send = screen.getByRole("button", {
      name: "发送",
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(props.onSend).toHaveBeenCalledTimes(1);
  });

  it("Enter 发送、Shift+Enter 不发送", () => {
    const props = setup({ draft: "继续" });
    const input = screen.getByLabelText("消息输入");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSend).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(props.onSend).toHaveBeenCalledTimes(1);
  });

  it("sendOnEnter 关闭时 Enter 不发送、Ctrl+Enter 发送", () => {
    const props = setup({ draft: "继续", sendOnEnter: false });
    const input = screen.getByLabelText("消息输入");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(props.onSend).toHaveBeenCalledTimes(1);
  });

  it("运行中显示停止并可中断", () => {
    const props = setup({ isRunning: true });
    const stop = screen.getByRole("button", { name: "停止生成" });
    fireEvent.click(stop);
    expect(props.onStop).toHaveBeenCalledTimes(1);
  });

  it("附件可按序号移除", () => {
    const props = setup({
      attachments: [
        { name: "合同.pdf", path: "/tmp/合同.pdf" },
        { name: "报价.xlsx", path: "/tmp/报价.xlsx" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "移除 报价.xlsx" }));
    expect(props.onRemoveAttachment).toHaveBeenCalledWith(1);
  });

  it("离线时才出现连接提示", () => {
    setup({ offlineReason: "网络不可达" });
    expect(screen.getByText(/连不上服务器/).textContent).toContain(
      "网络不可达",
    );
  });
});

describe("Composer 的 @ 引用", () => {
  beforeEach(() => {
    listWorkspace.mockClear();
  });

  function Harness(overrides: Partial<ComposerProps> = {}) {
    const [draft, setDraft] = useState("");
    return (
      <Composer
        draft={draft}
        attachments={[]}
        isRunning={false}
        sending={false}
        queuedCount={0}
        sendOnEnter
        placeholder="输入消息…"
        onDraftChange={setDraft}
        onAddAttachment={() => undefined}
        onRemoveAttachment={() => undefined}
        onSend={() => undefined}
        onStop={() => undefined}
        {...overrides}
      />
    );
  }

  it("打 @ 弹出工作目录文件，Enter 插入 @相对路径", async () => {
    render(<Harness />);
    const input = screen.getByLabelText("消息输入") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "看 @" } });

    expect(await screen.findByText("合同.pdf")).toBeTruthy();
    expect(screen.getByText("引用工作目录文件")).toBeTruthy();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("看 @legal/合同.pdf ");
    expect(screen.queryByText("引用工作目录文件")).toBeNull();
  });

  it("面板开着时 Enter 只插入引用，不发送消息", async () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    const input = screen.getByLabelText("消息输入");
    fireEvent.change(input, { target: { value: "@合同" } });
    await screen.findByText("合同.pdf");
    fireEvent.keyDown(screen.getByLabelText("消息输入"), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("邮箱里的 @ 不弹面板", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("消息输入"), {
      target: { value: "发给 foo@bar" },
    });
    expect(screen.queryByText("引用工作目录文件")).toBeNull();
    expect(listWorkspace).not.toHaveBeenCalled();
  });
});
