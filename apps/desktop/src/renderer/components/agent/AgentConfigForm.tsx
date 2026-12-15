import {
  Button,
  Checkbox,
  Input,
  SegmentedControl,
  Select,
} from "@/components/ui";
import { Switch } from "@/components/ui/Switch";
import { useModels } from "@/hooks/useModels";
import { cn } from "@/lib/utils";
import {
  type AgentConfig,
  type AgentMcpMode,
  type MasterModelSlot,
  type ToolGroupInfo,
  agentsApi,
} from "@/services/agents";
import { type McpServerView, listMcpServers } from "@/services/mcpServers";
import { useEffect, useMemo, useState } from "react";

const FALLBACK_TOOL_GROUPS: ToolGroupInfo[] = [
  {
    id: "files",
    label: "改文件",
    summary: "在工作目录或活档案里写入、修改文件。",
    tools: ["write_file", "edit_file"],
  },
  {
    id: "look",
    label: "看文件",
    summary: "读取文件、列出目录与全文检索。",
    tools: ["read_file", "list_dir", "grep_search"],
  },
  {
    id: "run",
    label: "跑命令",
    summary: "在本地执行 Shell 命令（高风险命令触发审批）。",
    tools: ["run_command"],
  },
  {
    id: "web",
    label: "上网",
    summary: "联网搜索，以及抓取网页正文。",
    tools: ["web_search", "web_fetch"],
  },
  {
    id: "ask_user",
    label: "问你",
    summary: "关键决策时停下来等你确认。",
    note: "关掉之后 Agent 不再主动弹提问卡片。",
    tools: ["ask_user"],
  },
];

const MCP_MODE_ITEMS: { value: AgentMcpMode; label: string }[] = [
  { value: "inherit", label: "全部已启用" },
  { value: "selected", label: "仅选定" },
  { value: "none", label: "不使用" },
];

function slotKey(slot: MasterModelSlot | null | undefined): string {
  if (!slot) return "";
  return `${slot.origin}:${slot.provider_id ?? ""}:${slot.model}`;
}

/**
 * Agent 配置表单（零卡片平面流）——复用于右侧抽屉「配置」与「新建 Agent」高级定制。
 * 以分组小标题 + 1px 细分割线排布，彻底消除多层圆角边框嵌套。
 */
export function AgentConfigForm({
  value,
  onChange,
  isMaster = false,
  disabled = false,
}: {
  value: AgentConfig;
  onChange: (next: AgentConfig) => void;
  isMaster?: boolean;
  disabled?: boolean;
}) {
  const { data: catalog } = useModels();
  const [toolGroups, setToolGroups] =
    useState<ToolGroupInfo[]>(FALLBACK_TOOL_GROUPS);
  const [defaultWorkspace, setDefaultWorkspace] = useState("");
  const [mcpServers, setMcpServers] = useState<McpServerView[]>([]);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      agentsApi.getSettings().catch(() => null),
      listMcpServers().catch(() => null),
    ]).then(([settingsRes, mcpRes]) => {
      if (!alive) return;
      if (settingsRes) {
        if (settingsRes.tool_groups.length > 0) {
          setToolGroups(settingsRes.tool_groups);
        }
        setDefaultWorkspace(
          settingsRes.effective_workspace_dir ||
            settingsRes.default_workspace_dir,
        );
      }
      if (mcpRes) {
        setMcpServers(mcpRes.data ?? []);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const modelOptions = useMemo(() => {
    const out: { value: string; label: string; slot: MasterModelSlot }[] = [];
    const seen = new Set<string>();
    for (const item of catalog?.models ?? []) {
      if (!item.available) continue;
      const slot: MasterModelSlot = {
        origin: item.origin,
        model: item.id,
        provider_id: item.origin === "byok" ? (item.provider_id ?? null) : null,
      };
      const key = slotKey(slot);
      if (seen.has(key)) continue;
      seen.add(key);
      const prefix =
        item.origin === "platform" ? "平台" : (item.provider_label ?? "自定义");
      out.push({
        value: key,
        label: `${prefix} · ${item.display_name || item.id}`,
        slot,
      });
    }
    return out;
  }, [catalog]);

  const currentModelValue = slotKey(value.model_override);
  const disabledSet = useMemo(
    () => new Set(value.disabled_tools),
    [value.disabled_tools],
  );
  const selectedMcpSet = useMemo(
    () => new Set(value.mcp_server_ids),
    [value.mcp_server_ids],
  );

  const toggleToolGroup = (groupId: string, enabled: boolean) => {
    const next = new Set(value.disabled_tools);
    if (enabled) next.delete(groupId);
    else next.add(groupId);
    onChange({ ...value, disabled_tools: Array.from(next) });
  };

  const toggleMcpId = (serverId: string, checked: boolean) => {
    const next = new Set(value.mcp_server_ids);
    if (checked) next.add(serverId);
    else next.delete(serverId);
    onChange({ ...value, mcp_server_ids: Array.from(next) });
  };

  const handleMaxStepsChange = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange({ ...value, max_steps: null });
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isNaN(parsed)) {
      onChange({
        ...value,
        max_steps: Math.max(5, Math.min(100, parsed)),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. 模型与工作目录 */}
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">
          模型与工作目录
        </h3>
        <div className="divide-y divide-border border-t border-border">
          <div className="space-y-2 py-3">
            <label
              htmlFor="agent-model-override"
              className="block text-sm text-foreground"
            >
              专属模型
            </label>
            <Select
              id="agent-model-override"
              aria-label="专属模型"
              disabled={disabled}
              value={currentModelValue}
              onChange={(e) => {
                const chosen =
                  modelOptions.find((o) => o.value === e.target.value)?.slot ??
                  null;
                onChange({ ...value, model_override: chosen });
              }}
            >
              <option value="">
                {isMaster ? "跟随主 Agent / 全局默认" : "跟随全局默认"}
              </option>
              {value.model_override &&
                !modelOptions.some((o) => o.value === currentModelValue) && (
                  <option value={currentModelValue}>
                    {value.model_override.model}
                  </option>
                )}
              {modelOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-2 py-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="agent-workspace-dir"
                className="text-sm text-foreground"
              >
                绑定工作目录
              </label>
              {value.workspace_dir && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => onChange({ ...value, workspace_dir: null })}
                >
                  恢复默认
                </Button>
              )}
            </div>
            <Input
              id="agent-workspace-dir"
              aria-label="绑定工作目录"
              disabled={disabled}
              value={value.workspace_dir ?? ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  workspace_dir: e.target.value || null,
                })
              }
              placeholder={
                defaultWorkspace
                  ? `跟随全局默认（${defaultWorkspace}）`
                  : "留空跟随全局默认工作目录"
              }
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">
              绑定后，该 Agent 默认在此目录读写文件与执行命令，目录内写文件免审批。
            </p>
          </div>
        </div>
      </section>

      {/* 2. 内置工具与 MCP */}
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">
          内置工具与 MCP
        </h3>
        <div className="divide-y divide-border border-t border-border">
          {toolGroups.map((group) => {
            const enabled = !disabledSet.has(group.id);
            return (
              <div
                key={group.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-foreground">{group.label}</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {group.summary}
                  </p>
                </div>
                <Switch
                  checked={enabled}
                  disabled={disabled}
                  label={group.label}
                  onCheckedChange={(checked) =>
                    toggleToolGroup(group.id, checked)
                  }
                />
              </div>
            );
          })}

          <div className="space-y-2.5 py-3">
            <div className="text-sm text-foreground">远程 MCP 服务挂载</div>
            <SegmentedControl<AgentMcpMode>
              aria-label="MCP 服务挂载模式"
              value={value.mcp_mode}
              onChange={(mode) =>
                onChange({
                  ...value,
                  mcp_mode: mode,
                  mcp_server_ids:
                    mode === "selected" ? value.mcp_server_ids : [],
                })
              }
              items={MCP_MODE_ITEMS}
              fit
            />
            {value.mcp_mode === "selected" && (
              <div className="divide-y divide-border/70 border-t border-border/70 pt-1">
                {mcpServers.length === 0 ? (
                  <p className="py-2 text-xs text-muted-foreground">
                    尚未注册远程 MCP 服务，可在「设置 → MCP 服务」添加。
                  </p>
                ) : (
                  mcpServers.map((srv) => {
                    const checked = selectedMcpSet.has(srv.id);
                    return (
                      <label
                        key={srv.id}
                        className={cn(
                          "flex cursor-pointer items-center justify-between gap-2 py-2 text-sm text-foreground",
                          disabled && "cursor-not-allowed opacity-60",
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {srv.name}
                        </span>
                        <Checkbox
                          disabled={disabled}
                          checked={checked}
                          onChange={(e) =>
                            toggleMcpId(srv.id, e.target.checked)
                          }
                        />
                      </label>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. 上下文与知识隔离 */}
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">
          上下文与知识隔离
        </h3>
        <div className="divide-y divide-border border-t border-border">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm text-foreground">
                注入共享记忆（SHARED.md）
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                关闭后本 Agent 不读取全局共享记忆，适合纯净隔离环境。
              </p>
            </div>
            <Switch
              checked={value.inject_shared_memory}
              disabled={disabled}
              label="注入共享记忆"
              onCheckedChange={(checked) =>
                onChange({ ...value, inject_shared_memory: checked })
              }
            />
          </div>

          {!isMaster && (
            <div className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-sm text-foreground">
                  允许跨 Agent 只读查阅
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  关闭后硬锁定仅访问自身档案目录与自身历史消息。
                </p>
              </div>
              <Switch
                checked={value.allow_cross_agent_read}
                disabled={disabled}
                label="允许跨 Agent 只读查阅"
                onCheckedChange={(checked) =>
                  onChange({ ...value, allow_cross_agent_read: checked })
                }
              />
            </div>
          )}
        </div>
      </section>

      {/* 4. 调度与运行护栏 */}
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">
          调度与运行护栏
        </h3>
        <div className="divide-y divide-border border-t border-border">
          {!isMaster && (
            <div className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-sm text-foreground">
                  允许主 Agent 查看与调度
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  关闭后设为仅用户直连，不进入主 Agent 花名册，主 Agent 不可查看、派活或删除。
                </p>
              </div>
              <Switch
                checked={value.master_accessible}
                disabled={disabled}
                label="允许主 Agent 查看与调度"
                onCheckedChange={(checked) =>
                  onChange({ ...value, master_accessible: checked })
                }
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="agent-max-steps"
                className="block text-sm text-foreground"
              >
                单轮最大步数
              </label>
              <p className="mt-0.5 text-xs text-muted-foreground">
                留空使用默认 25 步（允许范围 5–100）。
              </p>
            </div>
            <Input
              id="agent-max-steps"
              type="number"
              min={5}
              max={100}
              disabled={disabled}
              value={value.max_steps ?? ""}
              onChange={(e) => handleMaxStepsChange(e.target.value)}
              placeholder="25"
              className="w-24 shrink-0 text-right font-mono text-xs"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
