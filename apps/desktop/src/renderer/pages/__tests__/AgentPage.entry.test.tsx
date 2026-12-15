import { useAgentStore } from "@/stores/agents";
// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentPage } from "../AgentPage";

const masterSummary = {
  id: "m1",
  name: "主 Agent",
  is_master: true,
  pinned: false,
  has_unread: false,
  state: "idle" as const,
  queued_count: 0,
  model_override: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

const subSummary = {
  ...masterSummary,
  id: "a1",
  name: "报税",
  is_master: false,
};

vi.mock("@/services/agents", () => ({
  agentsApi: {
    getSettings: vi.fn(async () => ({
      workspace_dir: null,
      effective_workspace_dir: "/workspace",
      default_workspace_dir: "/workspace",
      default_model: null,
      master_model: null,
    })),
    getMaster: vi.fn(),
    getDetail: vi.fn(async (agentId: string) => ({
      agent: agentId === "a1" ? subSummary : masterSummary,
      messages: [],
    })),
    readFile: vi.fn(async () => ({
      path: "AGENT.md",
      content: "# 报税\n今年报税的分期与凭证都记在这里。\n",
    })),
    uploadAttachment: vi.fn(),
  },
}));

vi.mock("@/services/agentStream", () => ({
  agentStreamManager: {
    sendMessage: vi.fn(),
    stop: vi.fn(),
    attachStream: vi.fn(),
    detachReadonlyStream: vi.fn(),
  },
}));

function setSession(agentId: string, agent = masterSummary) {
  useAgentStore.setState({
    masterId: "m1",
    agents: { m1: masterSummary, a1: subSummary, [agentId]: agent },
    agentOrder: ["m1", "a1"],
    listLoaded: true,
    sessions: {
      [agentId]: {
        messages: [],
        config: null,
        effectiveWorkspaceDir: "/workspace",
        streamingMessageId: null,
        queuedCount: 0,
        draftInput: "",
        draftAttachments: [],
        loaded: true,
        loading: false,
        error: null,
      },
    },
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<AgentPage />} />
        <Route path="/agents/:agentId" element={<AgentPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AgentPage 入口", () => {
  beforeEach(() => {
    useAgentStore.getState().reset();
  });

  it("主 Agent 空态：问候 + 居中输入框 + 三条示例", async () => {
    setSession("m1");
    renderAt("/");

    expect(await screen.findByText("有什么事交给我处理？")).toBeTruthy();
    expect(screen.getByLabelText("消息输入").getAttribute("placeholder")).toBe(
      "说一句话，或把文件拖进来…",
    );
    const examples = screen.getAllByRole("button", {
      name: /整理成清单|固定流程|最近的进展/,
    });
    expect(examples).toHaveLength(3);
    expect(screen.getByText(/需要持续跟进的事/)).toBeTruthy();
  });

  it("子 Agent 空态：问候带事务名，并露一行 AGENT.md 摘要", async () => {
    setSession("a1", subSummary);
    renderAt("/agents/a1");

    expect(await screen.findByText("继续推进「报税」")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText("今年报税的分期与凭证都记在这里。")).toBeTruthy(),
    );
  });

  it("点示例只填入输入框，不直接发送", async () => {
    setSession("m1");
    renderAt("/");

    const example = await screen.findByRole("button", {
      name: "把这份 PDF 里的关键条款整理成清单",
    });
    fireEvent.click(example);
    await waitFor(() =>
      expect(useAgentStore.getState().sessions.m1.draftInput).toBe(
        "把这份 PDF 里的关键条款整理成清单",
      ),
    );
    const { agentStreamManager } = await import("@/services/agentStream");
    expect(agentStreamManager.sendMessage).not.toHaveBeenCalled();
  });

  it("加载未完成时不渲染输入框，避免空态先落底再居中", async () => {
    useAgentStore.setState({
      masterId: "m1",
      agents: { m1: masterSummary },
      agentOrder: ["m1"],
      sessions: {
        m1: {
          messages: [],
          config: null,
          effectiveWorkspaceDir: "/workspace",
          streamingMessageId: null,
          queuedCount: 0,
          draftInput: "",
          draftAttachments: [],
          loaded: false,
          loading: true,
          error: null,
        },
      },
    });
    const { agentsApi } = await import("@/services/agents");
    vi.mocked(agentsApi.getDetail).mockReturnValueOnce(
      new Promise(() => {}) as ReturnType<typeof agentsApi.getDetail>,
    );
    renderAt("/");

    expect(screen.getByText("加载中…")).toBeTruthy();
    expect(screen.queryByLabelText("消息输入")).toBeNull();
  });

  it("主 Agent 引导失败：显示错误与重试，重试成功后进入空态", async () => {
    const { agentsApi } = await import("@/services/agents");
    vi.mocked(agentsApi.getMaster)
      .mockRejectedValueOnce(new Error("服务暂时不可用"))
      .mockResolvedValueOnce(masterSummary as never);
    renderAt("/");

    expect(await screen.findByText("服务暂时不可用")).toBeTruthy();
    expect(screen.queryByLabelText("消息输入")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("有什么事交给我处理？")).toBeTruthy();
  });

  it("空态首条发送失败：错误显示在入口输入框旁", async () => {
    setSession("m1");
    const { agentStreamManager } = await import("@/services/agentStream");
    vi.mocked(agentStreamManager.sendMessage).mockRejectedValueOnce(
      new Error("网络断开"),
    );
    renderAt("/");

    const input = await screen.findByLabelText("消息输入");
    fireEvent.change(input, { target: { value: "帮我处理一份材料" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(await screen.findByText("网络断开")).toBeTruthy();
    expect(screen.getByLabelText("消息输入")).toBeTruthy();
  });

  it("子 Agent 加载失败：显示错误、重试与返回主 Agent", async () => {
    useAgentStore.setState({
      masterId: "m1",
      agents: { m1: masterSummary },
    });
    const { agentsApi } = await import("@/services/agents");
    vi.mocked(agentsApi.getDetail).mockRejectedValueOnce(new Error("加载失败"));
    renderAt("/agents/a1");

    expect(await screen.findByText("加载失败")).toBeTruthy();
    expect(screen.getByRole("button", { name: "返回主 Agent" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("继续推进「报税」")).toBeTruthy();
  });
});
