import { AgentConfigForm } from "@/components/agent/AgentConfigForm";
import { Button, Input, Textarea } from "@/components/ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { notifyError, notifySuccess } from "@/lib/toast";
import {
  type AgentConfig,
  DEFAULT_AGENT_CONFIG,
} from "@/services/agents";
import { useAgentStore } from "@/stores/agents";
import { useUIStore } from "@/stores/ui";
import { ChevronDown, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

export function CreateAgentDialog() {
  const open = useUIStore((s) => s.createAgentOpen);
  const seed = useUIStore((s) => s.createAgentSeed);
  const close = useUIStore((s) => s.closeCreateAgent);
  const createAgent = useAgentStore((s) => s.createAgent);
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [agentMd, setAgentMd] = useState("");
  const [config, setConfig] = useState<AgentConfig>(DEFAULT_AGENT_CONFIG);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(seed?.name ?? "");
    setAgentMd(seed?.agentMd ?? "");
    setConfig({
      ...DEFAULT_AGENT_CONFIG,
      ...(seed?.config ?? {}),
    });
    setShowAdvanced(Boolean(seed?.expandAdvanced));
    setSubmitting(false);
  }, [open, seed]);

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const created = await createAgent({
        name: trimmed,
        agent_md: agentMd.trim() ? agentMd : null,
        pinned: Boolean(seed?.pinned),
        config,
      });
      close();
      notifySuccess(`已创建「${created.name}」`);
      navigate(`/agents/${created.id}`);
    } catch (err) {
      notifyError(err, "创建 Agent 失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) close();
      }}
    >
      <DialogContent
        size="lg"
        className="flex max-h-[min(80vh,40rem)] flex-col"
        data-testid="create-agent-dialog"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>新建 Agent</DialogTitle>
        </DialogHeader>

        <DialogBody className="min-h-0 flex-1 space-y-4 overflow-y-auto py-2">
          <div className="space-y-1.5">
            <label
              htmlFor="create-agent-name"
              className="block text-xs font-medium text-foreground"
            >
              事务名称
            </label>
            <Input
              id="create-agent-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：前端重构、周报整理、代码审查"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && name.trim()) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="create-agent-md"
              className="block text-xs font-medium text-foreground"
            >
              初始活档案 AGENT.md（可选）
            </label>
            <Textarea
              id="create-agent-md"
              rows={4}
              value={agentMd}
              onChange={(e) => setAgentMd(e.target.value)}
              placeholder="写明这个 Agent 的目标、背景、约束或常用路径（随时可在右侧抽屉修改）"
            />
          </div>

          <div className="border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/50"
            >
              <span className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal
                  size={14}
                  className="shrink-0 text-muted-foreground"
                />
                <span className="text-sm font-medium text-foreground">
                  高级定制
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  模型 / 目录 / 工具 / MCP / 隔离
                </span>
              </span>
              {showAdvanced ? (
                <ChevronDown
                  size={15}
                  className="shrink-0 text-muted-foreground"
                />
              ) : (
                <ChevronRight
                  size={15}
                  className="shrink-0 text-muted-foreground"
                />
              )}
            </button>

            {showAdvanced && (
              <div className="pt-3">
                <AgentConfigForm
                  value={config}
                  onChange={setConfig}
                  disabled={submitting}
                />
              </div>
            )}
          </div>
        </DialogBody>

        <DialogFooter className="shrink-0 justify-end border-t border-border">
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={close}
          >
            取消
          </Button>
          <Button
            size="sm"
            disabled={!name.trim() || submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? "创建中…" : "创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
