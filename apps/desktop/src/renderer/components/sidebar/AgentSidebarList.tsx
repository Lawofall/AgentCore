import {
  Button,
  ConfirmDialog,
  IconButton,
  Input,
  SurfaceRow,
  SurfaceRowActions,
  SurfaceRowButton,
} from "@/components/ui";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { PreviewObstruct } from "@/components/ui/preview-obstruct";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { notifyError } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { type AgentSummary, agentsApi } from "@/services/agents";
import { useAgentStore } from "@/stores/agents";
import { SIDEBAR_DEFAULT_WIDTH } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import {
  CircleAlert,
  Copy,
  List,
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

function AgentStateIndicator({ agent }: { agent: AgentSummary }) {
  // Priority: waiting_user > running > has_unread
  if (agent.state === "waiting_user") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-sidebar-muted">
        <CircleAlert size={15} className="text-warning" aria-hidden />
        待处理
      </span>
    );
  }
  if (agent.state === "running") {
    return (
      <Loader2
        size={14}
        className="shrink-0 text-primary motion-safe:animate-spin"
        role="img"
        aria-label="运行中"
      />
    );
  }
  if (agent.has_unread) {
    return (
      <span
        role="img"
        aria-label="有未读产出"
        title="有未读产出"
        className="h-2 w-2 shrink-0 rounded-full bg-primary"
      />
    );
  }
  return null;
}

/** 主 Agent 固定在搜索下方，不随事务滚动。 */
export function MasterAgentRow({
  collapsed,
  onDismiss,
}: {
  collapsed: boolean;
  onDismiss?: () => void;
}) {
  const masterId = useAgentStore((s) => s.masterId);
  const agents = useAgentStore((s) => s.agents);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const masterAgent = masterId ? agents[masterId] : undefined;
  const open = () => {
    navigate("/");
    onDismiss?.();
  };

  if (collapsed) {
    return (
      <SimpleTooltip label={masterAgent?.name ?? "主 Agent"} side="right">
        <SurfaceRowButton
          active={pathname === "/"}
          aria-label="主 Agent"
          onClick={open}
          className="touch-row relative justify-center px-0"
        >
          <Sparkles size={18} className="shrink-0 text-primary" />
          {masterAgent &&
            (masterAgent.state !== "idle" || masterAgent.has_unread) && (
              <span
                className={cn(
                  "absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ring-sidebar",
                  masterAgent.state === "waiting_user"
                    ? "bg-warning"
                    : "bg-primary",
                )}
              />
            )}
        </SurfaceRowButton>
      </SimpleTooltip>
    );
  }

  return (
    <SurfaceRowButton
      active={pathname === "/"}
      onClick={open}
      className="touch-row text-left font-semibold"
    >
      <Sparkles size={18} className="shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate">
        {masterAgent?.name ?? "主 Agent"}
      </span>
      {masterAgent && <AgentStateIndicator agent={masterAgent} />}
    </SurfaceRowButton>
  );
}

function AgentRow({
  agent,
  active,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
}: {
  agent: AgentSummary;
  active: boolean;
  onOpen: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const togglePin = useAgentStore((s) => s.togglePin);

  const actions = (kind: "context" | "dropdown") => {
    const Item = kind === "context" ? ContextMenuItem : DropdownMenuItem;
    const Separator =
      kind === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
    return (
      <>
        <Item className="touch-row" onSelect={onRename}>
          <Pencil size={14} />
          重命名
        </Item>
        <Item
          className="touch-row"
          onSelect={() => void togglePin(agent.id, !agent.pinned)}
        >
          {agent.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          {agent.pinned ? "取消置顶" : "置顶"}
        </Item>
        <Item className="touch-row" onSelect={onDuplicate}>
          <Copy size={14} />
          复制配置新建
        </Item>
        <Separator />
        <Item className="touch-row" variant="danger" onSelect={onDelete}>
          <Trash2 size={14} />
          删除
        </Item>
      </>
    );
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SurfaceRow
          variant="sidebar"
          active={active}
          className="touch-row gap-0 px-0"
        >
          <SurfaceRowButton
            aria-current={active ? "page" : undefined}
            aria-description={agent.pinned ? "已置顶" : undefined}
            data-waiting={agent.state === "waiting_user" || undefined}
            title={agent.name}
            onClick={onOpen}
            className="touch-row min-w-0 flex-1 text-left hover:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                !active && "text-sidebar-list",
                (active || agent.has_unread) && "font-semibold",
              )}
            >
              {agent.name}
            </span>
            <AgentStateIndicator agent={agent} />
          </SurfaceRowButton>
          <SurfaceRowActions className="pr-1 has-[[data-state=open]]:flex">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  tone="sidebar"
                  aria-label={`${agent.name} 的更多操作`}
                  className="touch-target"
                >
                  <MoreHorizontal size={16} />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions("dropdown")}
              </DropdownMenuContent>
            </DropdownMenu>
          </SurfaceRowActions>
        </SurfaceRow>
      </ContextMenuTrigger>
      <ContextMenuContent>{actions("context")}</ContextMenuContent>
    </ContextMenu>
  );
}

export function AgentSidebarList({
  collapsed,
  onDismiss,
}: {
  collapsed: boolean;
  onDismiss?: () => void;
}) {
  const agents = useAgentStore((s) => s.agents);
  const agentOrder = useAgentStore((s) => s.agentOrder);
  const listLoaded = useAgentStore((s) => s.listLoaded);
  const fetchAgents = useAgentStore((s) => s.fetchAgents);
  const renameAgent = useAgentStore((s) => s.renameAgent);
  const deleteAgent = useAgentStore((s) => s.deleteAgent);
  const openCreateAgent = useUIStore((s) => s.openCreateAgent);

  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [renamingTarget, setRenamingTarget] = useState<AgentSummary | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState("");
  const [deletingTarget, setDeletingTarget] = useState<AgentSummary | null>(
    null,
  );
  const [listOpen, setListOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!listLoaded) {
      void fetchAgents();
    }
  }, [listLoaded, fetchAgents]);

  const subAgents = useMemo(
    () =>
      agentOrder
        .map((id) => agents[id])
        .filter((a): a is AgentSummary => Boolean(a && !a.is_master)),
    [agentOrder, agents],
  );

  const openRoute = (route: string) => {
    setListOpen(false);
    navigate(route);
    onDismiss?.();
  };

  const handleRenameSubmit = async () => {
    if (!renamingTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    await renameAgent(renamingTarget.id, trimmed);
    setRenamingTarget(null);
  };

  const handleDeleteConfirm = async () => {
    if (!deletingTarget) return;
    const id = deletingTarget.id;
    await deleteAgent(id);
    setDeletingTarget(null);
    if (pathname === `/agents/${id}`) {
      navigate("/");
    }
  };

  const handleDuplicate = async (target: AgentSummary) => {
    setListOpen(false);
    try {
      const [detail, mdDoc] = await Promise.all([
        agentsApi.getDetail(target.id, 1),
        agentsApi.readFile(target.id, "AGENT.md").catch(() => ({ content: "" })),
      ]);
      openCreateAgent({
        name: `${target.name} 副本`,
        agentMd: mdDoc.content,
        pinned: target.pinned,
        config: detail.config,
        expandAdvanced: Boolean(target.has_custom_config),
      });
      onDismiss?.();
    } catch (err) {
      notifyError(err, "读取原 Agent 配置失败");
    }
  };

  const triggerCreate = () => {
    setListOpen(false);
    openCreateAgent();
    onDismiss?.();
  };

  const hasWaiting = subAgents.some((ag) => ag.state === "waiting_user");

  const renderList = () => {
    if (subAgents.length === 0) {
      return (
        <p className="px-3 py-1 text-xs text-muted-foreground">
          在主 Agent 提出任务会自动创建，也可以点击 + 手动定制。
        </p>
      );
    }
    return subAgents.map((agent, index) => {
      const route = `/agents/${agent.id}`;
      return (
        <Fragment key={agent.id}>
          {!agent.pinned && subAgents[index - 1]?.pinned && (
            <hr className="mx-3 my-2 border-sidebar-border" />
          )}
          <AgentRow
            agent={agent}
            active={pathname === route}
            onOpen={() => openRoute(route)}
            onRename={() => {
              setRenamingTarget(agent);
              setRenameValue(agent.name);
            }}
            onDuplicate={() => void handleDuplicate(agent)}
            onDelete={() => setDeletingTarget(agent)}
          />
        </Fragment>
      );
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-2">
      {collapsed ? (
        <Popover open={listOpen} onOpenChange={setListOpen}>
          <PopoverTrigger asChild>
            <SurfaceRowButton
              active={listOpen || pathname.startsWith("/agents/")}
              aria-label="事务列表"
              aria-description={hasWaiting ? "有待处理的事务" : undefined}
              title={hasWaiting ? "事务列表 · 有待处理的事务" : "事务列表"}
              className="touch-row relative justify-center px-0"
            >
              <List size={18} />
              {hasWaiting && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-warning ring-2 ring-sidebar" />
              )}
            </SurfaceRowButton>
          </PopoverTrigger>
          <PopoverContent
            ref={popoverRef}
            aria-label="事务列表"
            side="right"
            align="start"
            collisionPadding={8}
            style={{ width: SIDEBAR_DEFAULT_WIDTH }}
            className="max-h-[var(--radix-popover-content-available-height)] overflow-y-auto bg-sidebar p-2"
            onOpenAutoFocus={(event) => {
              // 优先定位下一条待处理事务，选择后才切换主列。
              const panel = popoverRef.current;
              if (!panel) return;
              const waiting = Array.from(
                panel.querySelectorAll<HTMLButtonElement>(
                  "button[data-waiting]",
                ),
              );
              const current = panel.querySelector<HTMLButtonElement>(
                'button[aria-current="page"]',
              );
              const next = current ? waiting.indexOf(current) + 1 : 0;
              const target = waiting[next] ?? waiting[0] ?? current;
              if (target) {
                event.preventDefault();
                target.focus();
              }
            }}
          >
            <PreviewObstruct />
            <div className="mb-1 flex items-center justify-between px-2 py-1">
              <span className="text-xs font-medium text-sidebar-muted">
                事务
              </span>
              <IconButton
                size="sm"
                tone="sidebar"
                aria-label="新建 Agent"
                title="新建 Agent"
                onClick={triggerCreate}
              >
                <Plus size={14} />
              </IconButton>
            </div>
            {listOpen && renderList()}
          </PopoverContent>
        </Popover>
      ) : (
        <>
          <div className="mb-1 flex items-center justify-between px-3">
            <span className="text-xs font-medium text-sidebar-muted">事务</span>
            <SimpleTooltip label="新建 Agent" side="right">
              <IconButton
                size="sm"
                tone="sidebar"
                aria-label="新建 Agent"
                onClick={triggerCreate}
              >
                <Plus size={14} />
              </IconButton>
            </SimpleTooltip>
          </div>
          {renderList()}
        </>
      )}

      {/* 重命名弹窗 */}
      <Dialog
        open={Boolean(renamingTarget)}
        onOpenChange={(open) => {
          if (!open) setRenamingTarget(null);
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>重命名 Agent</DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="输入简短事务名"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleRenameSubmit();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRenamingTarget(null)}
            >
              取消
            </Button>
            <Button size="sm" onClick={() => void handleRenameSubmit()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认 */}
      <ConfirmDialog
        open={Boolean(deletingTarget)}
        onOpenChange={(open) => {
          if (!open) setDeletingTarget(null);
        }}
        title={`删除「${deletingTarget?.name ?? ""}」？`}
        description="该 Agent 的活档案目录将移入 .trash/，业务工作目录中的产出文件不会被删除。"
        confirmLabel="删除"
        tone="danger"
        onConfirm={() => void handleDeleteConfirm()}
      />
    </div>
  );
}
