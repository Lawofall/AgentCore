import { AgentConfigForm } from "@/components/agent/AgentConfigForm";
import { Markdown } from "@/components/chat/Markdown";
import {
  Button,
  ConfirmDialog,
  IconButton,
  Input,
  Textarea,
} from "@/components/ui";
import { APP_PATHS } from "@/lib/appPaths";
import { notifyError, notifySuccess } from "@/lib/toast";
import { uiGet, uiSet } from "@/lib/uiStorage";
import { cn } from "@/lib/utils";
import {
  type AgentConfig,
  type AgentLiveState,
  DEFAULT_AGENT_CONFIG,
  type IndexedFile,
  agentsApi,
} from "@/services/agents";
import { useAgentStore } from "@/stores/agents";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Eye,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";

export type DrawerTab = "profile" | "memory" | "config";

const DRAWER_WIDTH_KEY = "agentDrawerWidth";
const DRAWER_DEFAULT_WIDTH = 400;
const DRAWER_MIN_WIDTH = 340;
const DRAWER_MAX_WIDTH = 600;

function clampDrawerWidth(width: number): number {
  return Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, Math.round(width)));
}

/**
 * 右侧上下文检查器抽屉（可拖拽调宽）：
 * - 顶部单行下划线 Tab（档案 / 记忆 / 配置）+ 刷新/关闭
 * - 档案：画布直铺 Markdown，去外层套娃框
 * - 记忆：单层钻取（列表 → 详情 + 返回列表），删除必经 ConfirmDialog
 * - 配置：零卡片平面流表单，恢复默认必经 ConfirmDialog，反馈统一走 Toast
 */
export function AgentProfileDrawer({
  agentId,
  agentName,
  isMaster = false,
  agentState = "idle",
  agentUpdatedAt = "",
  agentConfig = null,
  isNarrow,
  initialTab = "profile",
  onClose,
}: {
  agentId: string;
  agentName: string;
  isMaster?: boolean;
  agentState?: AgentLiveState;
  agentUpdatedAt?: string;
  agentConfig?: AgentConfig | null;
  isNarrow: boolean;
  initialTab?: DrawerTab;
  onClose: () => void;
}) {
  const updateAgentConfig = useAgentStore((s) => s.updateAgentConfig);
  const navigate = useNavigate();

  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    const stored = uiGet<number>(DRAWER_WIDTH_KEY);
    return typeof stored === "number"
      ? clampDrawerWidth(stored)
      : DRAWER_DEFAULT_WIDTH;
  });
  const [resizing, setResizing] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // AGENT.md state
  const [agentMd, setAgentMd] = useState("");
  const [savedAgentMd, setSavedAgentMd] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);

  // memory/*.md state
  const [memories, setMemories] = useState<IndexedFile[]>([]);
  const [selectedMem, setSelectedMem] = useState<string | null>(null);
  const [memContent, setMemContent] = useState("");
  const [savedMemContent, setSavedMemContent] = useState("");
  const [editingMem, setEditingMem] = useState(false);
  const [creatingMem, setCreatingMem] = useState(false);
  const [newMemName, setNewMemName] = useState("");
  const [deletingMem, setDeletingMem] = useState<IndexedFile | null>(null);

  // config.json state
  const [configDraft, setConfigDraft] = useState<AgentConfig>(
    agentConfig ?? DEFAULT_AGENT_CONFIG,
  );
  const [savedConfig, setSavedConfig] = useState<AgentConfig>(
    agentConfig ?? DEFAULT_AGENT_CONFIG,
  );

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const profileDirty = agentMd !== savedAgentMd;
  const memDirty = Boolean(selectedMem) && memContent !== savedMemContent;
  const configDirty =
    JSON.stringify(configDraft) !== JSON.stringify(savedConfig);
  const profileDirtyRef = useRef(profileDirty);
  const memDirtyRef = useRef(memDirty);
  const configDirtyRef = useRef(configDirty);
  const selectedMemRef = useRef(selectedMem);
  profileDirtyRef.current = profileDirty;
  memDirtyRef.current = memDirty;
  configDirtyRef.current = configDirty;
  selectedMemRef.current = selectedMem;

  useEffect(() => {
    if (!agentConfig) return;
    setSavedConfig(agentConfig);
    if (!configDirtyRef.current) {
      setConfigDraft(agentConfig);
    }
  }, [agentConfig]);

  const loadAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = opts?.silent === true;
      if (!silent) {
        setLoading(true);
      }
      try {
        const [mdDoc, filesList, detail] = await Promise.all([
          agentsApi.readFile(agentId, "AGENT.md"),
          agentsApi.listFiles(agentId),
          agentsApi.getDetail(agentId, 1),
        ]);
        if (!silent || !profileDirtyRef.current) {
          setAgentMd(mdDoc.content);
          setSavedAgentMd(mdDoc.content);
        }
        setMemories(filesList.memories);
        setSavedConfig(detail.config);
        if (!silent || !configDirtyRef.current) {
          setConfigDraft(detail.config);
        }
        const openMem = selectedMemRef.current;
        if (openMem && (!silent || !memDirtyRef.current)) {
          const stillExists = filesList.memories.some(
            (m) => m.rel_path === openMem,
          );
          if (stillExists) {
            const memDoc = await agentsApi.readFile(agentId, openMem);
            setMemContent(memDoc.content);
            setSavedMemContent(memDoc.content);
          } else {
            setSelectedMem(null);
            setMemContent("");
            setSavedMemContent("");
            setEditingMem(false);
          }
        }
      } catch (err) {
        if (!silent) {
          notifyError(err, "加载档案失败");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [agentId],
  );

  // Full reset & load when switching active Agent
  useEffect(() => {
    setSelectedMem(null);
    setMemContent("");
    setSavedMemContent("");
    setEditingProfile(false);
    setEditingMem(false);
    setCreatingMem(false);
    void loadAll();
  }, [loadAll]);

  // Silent auto-refresh when the Agent finishes a turn or updates on disk
  const prevStateRef = useRef<AgentLiveState>(agentState);
  const prevUpdatedRef = useRef<string>(agentUpdatedAt);
  useEffect(() => {
    const finishedTurn =
      prevStateRef.current === "running" && agentState !== "running";
    const updatedWhileIdle =
      Boolean(agentUpdatedAt) &&
      prevUpdatedRef.current !== "" &&
      prevUpdatedRef.current !== agentUpdatedAt &&
      agentState !== "running";
    prevStateRef.current = agentState;
    prevUpdatedRef.current = agentUpdatedAt;
    if (finishedTurn || updatedWhileIdle) {
      void loadAll({ silent: true });
    }
  }, [agentState, agentUpdatedAt, loadAll]);

  const onResizeStart = (e: ReactPointerEvent) => {
    if (isNarrow) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = drawerWidth;
    setResizing(true);
    let latest = startWidth;
    const onMove = (ev: PointerEvent) => {
      latest = clampDrawerWidth(startWidth - (ev.clientX - startX));
      setDrawerWidth(latest);
    };
    const onUp = () => {
      setResizing(false);
      uiSet(DRAWER_WIDTH_KEY, latest);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resetWidth = () => {
    setDrawerWidth(DRAWER_DEFAULT_WIDTH);
    uiSet(DRAWER_WIDTH_KEY, DRAWER_DEFAULT_WIDTH);
  };

  const openMemoryFile = async (relPath: string) => {
    setSelectedMem(relPath);
    setEditingMem(false);
    try {
      const doc = await agentsApi.readFile(agentId, relPath);
      setMemContent(doc.content);
      setSavedMemContent(doc.content);
    } catch (err) {
      notifyError(err, "读取记忆失败");
    }
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      await agentsApi.writeFile(agentId, "AGENT.md", agentMd);
      setSavedAgentMd(agentMd);
      notifySuccess("已保存档案");
    } catch (err) {
      notifyError(err, "保存档案失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMemory = async () => {
    if (!selectedMem) return;
    setSaving(true);
    try {
      await agentsApi.writeFile(agentId, selectedMem, memContent);
      setSavedMemContent(memContent);
      const filesList = await agentsApi.listFiles(agentId);
      setMemories(filesList.memories);
      notifySuccess("已保存记忆");
    } catch (err) {
      notifyError(err, "保存记忆失败");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateMemory = async () => {
    const raw = newMemName.trim().replace(/^memory\//, "");
    if (!raw) return;
    const filename = raw.endsWith(".md") ? raw : `${raw}.md`;
    const relPath = `memory/${filename}`;
    const starter = `---\ndescription: 请填写何时查阅这篇记忆\n---\n\n# ${filename.replace(/\.md$/, "")}\n\n`;
    setSaving(true);
    try {
      await agentsApi.writeFile(agentId, relPath, starter);
      setCreatingMem(false);
      setNewMemName("");
      const filesList = await agentsApi.listFiles(agentId);
      setMemories(filesList.memories);
      setSelectedMem(relPath);
      setMemContent(starter);
      setSavedMemContent(starter);
      setEditingMem(true);
    } catch (err) {
      notifyError(err, "创建记忆失败");
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteMemory = async () => {
    if (!deletingMem) return;
    const relPath = deletingMem.rel_path;
    setDeletingMem(null);
    try {
      await agentsApi.deleteFile(agentId, relPath);
      if (selectedMem === relPath) {
        setSelectedMem(null);
        setMemContent("");
        setSavedMemContent("");
        setEditingMem(false);
      }
      const filesList = await agentsApi.listFiles(agentId);
      setMemories(filesList.memories);
      notifySuccess(`已删除 ${deletingMem.name}.md`);
    } catch (err) {
      notifyError(err, "删除记忆失败");
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await updateAgentConfig(agentId, configDraft);
      setSavedConfig(configDraft);
      notifySuccess("配置已保存，下回合立即生效");
    } catch (err) {
      notifyError(err, "保存配置失败");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleResetConfig = async () => {
    setResetConfirmOpen(false);
    setSavingConfig(true);
    try {
      await updateAgentConfig(agentId, DEFAULT_AGENT_CONFIG);
      setConfigDraft(DEFAULT_AGENT_CONFIG);
      setSavedConfig(DEFAULT_AGENT_CONFIG);
      notifySuccess("已恢复默认配置");
    } catch (err) {
      notifyError(err, "恢复默认失败");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleEditorKeyDown = (
    e: KeyboardEvent<HTMLTextAreaElement>,
    onSave: () => Promise<void>,
    dirty: boolean,
  ) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (dirty && !saving) {
        void onSave();
      }
    }
  };

  const selectedMemItem = selectedMem
    ? memories.find((m) => m.rel_path === selectedMem)
    : null;

  const tabs: { value: DrawerTab; label: string; count?: number }[] = [
    { value: "profile", label: "档案" },
    { value: "memory", label: "记忆", count: memories.length },
    { value: "config", label: "配置" },
  ];

  return (
    <aside
      className={cn(
        "relative flex h-full flex-col border-l border-border bg-background",
        isNarrow ? "fixed inset-0 z-50 w-full" : "shrink-0",
        !isNarrow && !resizing && "transition-[width] duration-fast",
      )}
      style={isNarrow ? undefined : { width: drawerWidth }}
      aria-label={`${agentName} 活档案`}
    >
      {/* Left-edge drag resizer (mirrors main Sidebar resizer) */}
      {!isNarrow && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整面板宽度（双击还原默认）"
          onPointerDown={onResizeStart}
          onDoubleClick={resetWidth}
          className="absolute left-0 top-0 z-10 h-full w-1 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40"
        />
      )}

      {/* Single compact top bar: underline Tabs + refresh/close */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div
          role="tablist"
          aria-label="档案视图切换"
          className="flex h-full items-stretch gap-4"
        >
          {tabs.map((item) => {
            const active = tab === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.value)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 text-sm transition-colors",
                  active
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {item.count}
                  </span>
                )}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-foreground" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            size="sm"
            aria-label="刷新档案"
            title="刷新"
            onClick={() => void loadAll()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </IconButton>
          <IconButton
            size="sm"
            aria-label="关闭活档案"
            title="关闭"
            onClick={onClose}
          >
            <X size={15} />
          </IconButton>
        </div>
      </div>

      {/* Tab 1: 档案 (AGENT.md) — zero nested card wrapper */}
      {tab === "profile" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 px-5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="truncate font-mono">AGENT.md</span>
              {profileDirty && (
                <span className="shrink-0 text-primary">· 未保存</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditingProfile((v) => !v)}
              >
                {editingProfile ? <Eye size={13} /> : <Pencil size={13} />}
                <span>{editingProfile ? "预览" : "编辑"}</span>
              </Button>
              {editingProfile && (
                <Button
                  size="sm"
                  disabled={!profileDirty || saving}
                  onClick={() => void handleSaveProfile()}
                >
                  <Save size={13} />
                  <span>{saving ? "保存中…" : "保存"}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            {editingProfile ? (
              <Textarea
                aria-label="编辑档案"
                value={agentMd}
                onChange={(e) => setAgentMd(e.target.value)}
                onKeyDown={(e) =>
                  handleEditorKeyDown(e, handleSaveProfile, profileDirty)
                }
                placeholder="# 目标、现状、本地路径、关键约束"
                className="h-full min-h-[20rem] resize-none font-mono text-xs leading-relaxed"
              />
            ) : agentMd.trim() ? (
              <Markdown content={agentMd} />
            ) : (
              <p className="py-6 text-xs text-muted-foreground">
                暂无档案内容，点击右上角「编辑」补充。
              </p>
            )}
          </div>

          {isMaster && (
            <div className="shrink-0 border-t border-border px-5 py-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(APP_PATHS.more.knowledge);
                }}
                className="flex w-full items-center justify-between gap-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>管理全局共享记忆</span>
                <ArrowUpRight size={13} />
              </button>
            </div>
          )}
        </div>
      ) : tab === "memory" ? (
        /* Tab 2: 记忆 — Master → Detail single-level drill-down (zero double-scroll) */
        selectedMem ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedMem(null);
                  setEditingMem(false);
                }}
                className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft size={14} className="shrink-0" />
                <span className="truncate font-medium text-foreground">
                  {selectedMemItem?.name ?? selectedMem.replace(/^memory\//, "")}
                  .md
                </span>
                {memDirty && (
                  <span className="shrink-0 text-primary">· 未保存</span>
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditingMem((v) => !v)}
                >
                  {editingMem ? <Eye size={13} /> : <Pencil size={13} />}
                  <span>{editingMem ? "预览" : "编辑"}</span>
                </Button>
                {editingMem && (
                  <Button
                    size="sm"
                    disabled={!memDirty || saving}
                    onClick={() => void handleSaveMemory()}
                  >
                    <Save size={13} />
                    <span>{saving ? "保存中…" : "保存"}</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {editingMem ? (
                <Textarea
                  aria-label="编辑记忆内容"
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  onKeyDown={(e) =>
                    handleEditorKeyDown(e, handleSaveMemory, memDirty)
                  }
                  className="h-full min-h-[20rem] resize-none font-mono text-xs leading-relaxed"
                />
              ) : (
                <Markdown content={memContent} />
              )}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2 px-5 py-2.5">
              <span className="text-xs text-muted-foreground">
                按需检索的长期记忆
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCreatingMem((v) => !v)}
              >
                <Plus size={13} />
                <span>新建</span>
              </Button>
            </div>

            {creatingMem && (
              <div className="flex shrink-0 items-center gap-2 px-5 pb-3">
                <Input
                  value={newMemName}
                  onChange={(e) => setNewMemName(e.target.value)}
                  placeholder="例如 architecture.md"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCreateMemory();
                    } else if (e.key === "Escape") {
                      setCreatingMem(false);
                      setNewMemName("");
                    }
                  }}
                />
                <Button
                  size="sm"
                  className="shrink-0"
                  disabled={!newMemName.trim() || saving}
                  onClick={() => void handleCreateMemory()}
                >
                  创建
                </Button>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
              {memories.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  暂无记忆文件
                </p>
              ) : (
                <div className="divide-y divide-border border-t border-border">
                  {memories.map((m) => (
                    <div
                      key={m.rel_path}
                      className="group flex items-center gap-2 py-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => void openMemoryFile(m.rel_path)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <FileText
                          size={14}
                          className="shrink-0 text-muted-foreground"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-foreground group-hover:text-primary">
                            {m.name}.md
                          </div>
                          {m.description && (
                            <div className="mt-0.5 truncate text-xs text-muted-foreground">
                              {m.description}
                            </div>
                          )}
                        </div>
                        <ChevronRight
                          size={14}
                          className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                        />
                      </button>
                      <IconButton
                        size="sm"
                        aria-label={`删除 ${m.name}`}
                        onClick={() => setDeletingMem(m)}
                        className="opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100"
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        /* Tab 3: 配置 — zero-card flat form */
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <AgentConfigForm
              value={configDraft}
              onChange={setConfigDraft}
              isMaster={isMaster}
              disabled={savingConfig}
            />
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-5 py-3">
            <Button
              size="sm"
              variant="ghost"
              disabled={savingConfig}
              onClick={() => setResetConfirmOpen(true)}
            >
              <RotateCcw size={13} />
              <span>恢复默认</span>
            </Button>
            <div className="flex items-center gap-2">
              {configDirty && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() => setConfigDraft(savedConfig)}
                >
                  取消
                </Button>
              )}
              <Button
                size="sm"
                disabled={!configDirty || savingConfig}
                onClick={() => void handleSaveConfig()}
              >
                <Save size={13} />
                <span>{savingConfig ? "保存中…" : "保存配置"}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingMem)}
        onOpenChange={(open) => {
          if (!open) setDeletingMem(null);
        }}
        title={`删除记忆「${deletingMem?.name ?? ""}.md」？`}
        description="删除后该记忆文件将从磁盘移除，无法撤销。"
        confirmLabel="删除"
        tone="danger"
        onConfirm={() => void confirmDeleteMemory()}
      />

      <ConfirmDialog
        open={resetConfirmOpen}
        onOpenChange={setResetConfirmOpen}
        title="恢复默认配置？"
        description="将清空当前 Agent 的专属模型、工作目录、工具开关与隔离设置，恢复为全局默认。"
        confirmLabel="恢复默认"
        tone="danger"
        busy={savingConfig}
        onConfirm={() => void handleResetConfig()}
      />
    </aside>
  );
}
