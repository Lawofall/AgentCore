// @vitest-environment jsdom
import { CreateAgentDialog } from "@/components/agent/CreateAgentDialog";
import { agentsApi } from "@/services/agents";
import { useAgentStore } from "@/stores/agents";
import { useUIStore } from "@/stores/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useModels", () => ({
  useModels: () => ({ data: { models: [] } }),
}));

vi.mock("@/services/mcpServers", () => ({
  listMcpServers: vi.fn().mockResolvedValue({ data: [], total: 0 }),
}));

describe("CreateAgentDialog", () => {
  beforeEach(() => {
    useAgentStore.getState().reset();
    useUIStore.getState().closeCreateAgent();
    vi.spyOn(agentsApi, "getSettings").mockResolvedValue({
      workspace_dir: null,
      effective_workspace_dir: "/tmp/ws",
      default_workspace_dir: "/tmp/ws",
      default_model: null,
      master_model: null,
      tool_groups: [
        {
          id: "files",
          label: "改文件",
          summary: "在工作目录里写文件。",
          tools: ["write_file", "edit_file"],
        },
        {
          id: "run",
          label: "跑命令",
          summary: "执行本地 Shell 命令。",
          tools: ["run_command"],
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("creates a deeply customized sub-agent and navigates to its page", async () => {
    const createSpy = vi.spyOn(agentsApi, "create").mockResolvedValue({
      id: "ag-custom-1",
      name: "代码审查",
      is_master: false,
      pinned: true,
      has_unread: false,
      state: "idle",
      queued_count: 0,
      has_custom_config: true,
      master_accessible: false,
      created_at: "2026-12-15T00:00:00Z",
      updated_at: "2026-12-15T00:00:00Z",
    });

    useUIStore.getState().openCreateAgent();
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="/" element={<CreateAgentDialog />} />
            <Route path="/agents/:id" element={<div>AGENT_DEST</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("事务名称"), {
      target: { value: "代码审查" },
    });
    fireEvent.change(screen.getByLabelText("初始活档案 AGENT.md（可选）"), {
      target: { value: "# 代码审查\n\n仅做只读审查" },
    });

    // Expand advanced customization
    fireEvent.click(
      screen.getByRole("button", { name: /高级定制/ }),
    );
    fireEvent.change(screen.getByLabelText("绑定工作目录"), {
      target: { value: "C:/Project/Demo" },
    });
    // Turn off "跑命令" tool group and master accessibility
    fireEvent.click(screen.getByRole("switch", { name: "跑命令" }));
    fireEvent.click(
      screen.getByRole("switch", { name: "允许主 Agent 查看与调度" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "创建" }));

    await waitFor(() => {
      expect(screen.getByText("AGENT_DEST")).toBeTruthy();
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    const payload = createSpy.mock.calls[0][0];
    expect(payload.name).toBe("代码审查");
    expect(payload.agent_md).toContain("仅做只读审查");
    expect(payload.pinned).toBe(false);
    expect(payload.config?.workspace_dir).toBe("C:/Project/Demo");
    expect(payload.config?.disabled_tools).toContain("run");
    expect(payload.config?.master_accessible).toBe(false);
    expect(useAgentStore.getState().agents["ag-custom-1"]?.name).toBe("代码审查");
  });
});
