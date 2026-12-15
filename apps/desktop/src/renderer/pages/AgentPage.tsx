import {
  AgentProfileDrawer,
  type DrawerTab,
} from "@/components/agent/AgentProfileDrawer";
import { Composer } from "@/components/agent/Composer";
import {
  RewindConfirm,
  UserMessageBubble,
} from "@/components/agent/UserMessageBubble";
import { ProcessTimeline } from "@/components/chat/message-bubble/ProcessTimeline";
import {
  Button,
  DecisionCard,
  DecisionCardFooter,
  DecisionCardIcon,
  IconButton,
  Input,
} from "@/components/ui";
import { useComposerDockFlip } from "@/hooks/useComposerDockFlip";
import { agentEntryCopy, agentMdGist } from "@/lib/agentEntry";
import { messageProcess } from "@/lib/agentProcess";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import { cn } from "@/lib/utils";
import { type ResendIntent, agentStreamManager } from "@/services/agentStream";
import {
  type AgentAttachment,
  type AgentMessage,
  type AgentPendingInteraction,
  agentsApi,
} from "@/services/agents";
import { useAgentStore } from "@/stores/agents";
import { useServerHealthStore } from "@/stores/serverHealth";
import { useUIStore } from "@/stores/ui";
import {
  ArrowDown,
  Check,
  Copy,
  HelpCircle,
  Loader2,
  PanelRight,
  PanelRightClose,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

function PendingInteractionCard({
  agentId,
  interaction,
}: {
  agentId: string;
  interaction: AgentPendingInteraction;
}) {
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (response: Record<string, unknown>) => {
    setSubmitting(true);
    try {
      await agentStreamManager.respondInteraction(
        agentId,
        interaction.interaction_id,
        response,
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (interaction.kind === "approval") {
    const toolName = String(interaction.payload.tool_name ?? "操作");
    const args = (interaction.payload.args ?? {}) as Record<string, unknown>;
    const summaryLine =
      typeof args.command === "string"
        ? args.command
        : typeof args.file_path === "string"
          ? args.file_path
          : typeof args.path === "string"
            ? args.path
            : typeof args.url === "string"
              ? args.url
              : null;
    return (
      <DecisionCard tone="primary" animate>
        <div className="flex items-start gap-2">
          <DecisionCardIcon tone="primary">
            <ShieldAlert size={16} />
          </DecisionCardIcon>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="text-sm font-medium text-foreground">
              需要审批执行：{toolName}
            </div>
            {summaryLine ? (
              <div className="rounded-lg bg-muted px-3 py-2 font-mono text-xs text-foreground break-all">
                {summaryLine}
              </div>
            ) : null}
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {summaryLine ? "查看完整参数" : "查看参数"}
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted p-2 font-mono text-xs text-foreground">
                {JSON.stringify(args, null, 2)}
              </pre>
            </details>
          </div>
        </div>
        <DecisionCardFooter tone="primary">
          <Button
            size="sm"
            variant="outline"
            disabled={submitting}
            onClick={() => void submit({ approved: false, reason: "用户拒绝" })}
          >
            拒绝
          </Button>
          <Button
            size="sm"
            disabled={submitting}
            onClick={() => void submit({ approved: true })}
          >
            同意执行
          </Button>
        </DecisionCardFooter>
      </DecisionCard>
    );
  }

  const question = String(interaction.payload.question ?? "请确认：");
  const options = Array.isArray(interaction.payload.options)
    ? interaction.payload.options.map(String)
    : [];

  return (
    <DecisionCard tone="primary" animate>
      <div className="flex items-start gap-2">
        <DecisionCardIcon tone="primary">
          <HelpCircle size={16} />
        </DecisionCardIcon>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="text-sm font-medium text-foreground">{question}</div>
          {options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {options.map((opt) => (
                <Button
                  key={opt}
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => void submit({ answer: opt })}
                >
                  {opt}
                </Button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="输入你的回复…"
              onKeyDown={(e) => {
                if (e.key === "Enter" && answer.trim()) {
                  e.preventDefault();
                  void submit({ answer: answer.trim() });
                }
              }}
            />
            <Button
              size="sm"
              disabled={submitting || !answer.trim()}
              onClick={() => void submit({ answer: answer.trim() })}
            >
              回复
            </Button>
          </div>
        </div>
      </div>
    </DecisionCard>
  );
}

function MessageRow({
  agentId,
  message,
  isStreaming,
  trailingCount,
  canRewind,
  blockedReason,
  sendOnEnter,
  onResend,
  onRegenerate,
}: {
  agentId: string;
  message: AgentMessage;
  isStreaming: boolean;
  trailingCount: number;
  canRewind: boolean;
  blockedReason?: string;
  sendOnEnter: boolean;
  onResend: (
    content: string,
    attachments: AgentAttachment[],
  ) => Promise<boolean>;
  onRegenerate: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const process = useMemo(() => messageProcess(message), [message]);

  const handleCopy = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard permission unavailable */
    }
  };

  if (message.role === "user") {
    return (
      <UserMessageBubble
        message={message}
        trailingCount={trailingCount}
        canRewind={canRewind}
        blockedReason={blockedReason}
        sendOnEnter={sendOnEnter}
        onResend={onResend}
      />
    );
  }

  const showCopy = !isStreaming && message.content.trim().length > 0;
  // 重新生成 = 砍掉这条回复（及之后）再跑一遍，所以流式进行中不给点；
  // 后面还有消息时，先让确认条把「会作废」讲清楚。
  const showRegenerate = !isStreaming;
  const needsConfirm = trailingCount > 0;

  const regenerate = async () => {
    if (regenerating) return;
    setRegenerating(true);
    try {
      const ok = await onRegenerate();
      if (ok) setConfirming(false);
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="group/msg space-y-3">
      <ProcessTimeline
        process={process}
        isStreaming={isStreaming}
        fallbackContent={message.content}
        messageId={message.id}
      />
      {message.pending_interaction && (
        <PendingInteractionCard
          agentId={agentId}
          interaction={message.pending_interaction}
        />
      )}
      {message.status === "interrupted" && (
        <div className="text-xs text-muted-foreground">已中断</div>
      )}
      {message.status === "error" && (
        <div className="text-xs text-destructive">本回合执行出错</div>
      )}
      {confirming && (
        <RewindConfirm
          count={trailingCount}
          busy={regenerating}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void regenerate()}
        />
      )}
      {(showCopy || showRegenerate) && (
        <div
          className={cn(
            "flex items-center gap-1 pt-0.5 transition-opacity",
            trailingCount > 0 &&
              "opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100",
          )}
        >
          {showCopy && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleCopy()}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "已复制" : "复制"}</span>
            </Button>
          )}
          {showRegenerate && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                needsConfirm ? setConfirming(true) : void regenerate()
              }
              disabled={!canRewind || regenerating}
              title={canRewind ? "换一种答法重跑这一轮" : blockedReason}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcw size={13} />
              <span>{regenerating ? "重跑中…" : "重新生成"}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function AgentPage() {
  const { agentId: paramAgentId } = useParams<{ agentId?: string }>();
  const navigate = useNavigate();
  const { isNarrow } = useNarrowLayoutState();

  const masterId = useAgentStore((s) => s.masterId);
  const agents = useAgentStore((s) => s.agents);
  const sessions = useAgentStore((s) => s.sessions);
  const ensureMaster = useAgentStore((s) => s.ensureMaster);
  const openAgent = useAgentStore((s) => s.openAgent);
  const setDraftInput = useAgentStore((s) => s.setDraftInput);
  const addDraftAttachment = useAgentStore((s) => s.addDraftAttachment);
  const removeDraftAttachment = useAgentStore((s) => s.removeDraftAttachment);
  const setSessionError = useAgentStore((s) => s.setSessionError);

  const sendOnEnter = useUIStore((s) => s.sendOnEnter);
  // 连不上服务器时，入口自己说出来 —— 免得人打完一长段才发现发不出去。
  const offlineReason = useServerHealthStore((s) =>
    s.status === "offline" ? (s.reason ?? "稍后重试") : null,
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("profile");
  const [sending, setSending] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  /** 一次性信号：真·空态里发出第一条消息时才 +1，让输入框滑下去；切 Agent 不动画。 */
  const [armToken, setArmToken] = useState(0);
  const [agentGist, setAgentGist] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const flipRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  // Resolve target agentId (`/` -> masterId, `/agents/:agentId` -> paramAgentId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: bootstrapAttempt 是失败后的重试信号
  useEffect(() => {
    if (paramAgentId || masterId) {
      setBootstrapError(null);
      return;
    }
    let cancelled = false;
    setBootstrapError(null);
    void ensureMaster().catch((err) => {
      if (!cancelled) {
        setBootstrapError(err instanceof Error ? err.message : "加载失败");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [paramAgentId, masterId, ensureMaster, bootstrapAttempt]);

  const activeAgentId = paramAgentId ?? masterId;
  const activeAgent = activeAgentId ? agents[activeAgentId] : undefined;
  const session = activeAgentId ? sessions[activeAgentId] : undefined;

  // Load detail & attach live stream if currently running in background
  useEffect(() => {
    if (!activeAgentId) return;
    let cancelled = false;
    void openAgent(activeAgentId).then(() => {
      if (cancelled) return;
      const latest = useAgentStore.getState().agents[activeAgentId];
      if (
        latest &&
        (latest.state === "running" || latest.state === "waiting_user")
      ) {
        void agentStreamManager.attachStream(activeAgentId);
      }
    });
    return () => {
      cancelled = true;
      agentStreamManager.detachReadonlyStream(activeAgentId);
    };
  }, [activeAgentId, openAgent]);

  // Reset stick-to-bottom when switching active Agent
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeAgentId 是复位信号
  useEffect(() => {
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
  }, [activeAgentId]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 80;
    stickToBottomRef.current = near;
    setShowScrollBottom(!near);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    bottomRef.current?.scrollIntoView({ behavior, block: "end" });
  }, []);

  // Auto-scroll only when stick-to-bottom is active (never fight manual upward scrolling)
  const messageCount = session?.messages.length ?? 0;
  const lastMsg = session?.messages[messageCount - 1];
  const lastContentLen = lastMsg?.content.length ?? 0;
  const lastToolCount = lastMsg?.tool_steps.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 工具步与正文长度只作重滚触发
  useEffect(() => {
    if (!activeAgentId || (messageCount === 0 && lastContentLen === 0)) return;
    if (!stickToBottomRef.current) return;
    bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [activeAgentId, messageCount, lastContentLen, lastToolCount]);

  const draft = session?.draftInput ?? "";
  const draftAttachments = session?.draftAttachments ?? [];

  const isRunning =
    activeAgent?.state === "running" || Boolean(session?.streamingMessageId);

  // 入口四态：引导/加载中 → 失败可重试 → 空态居中 → 有消息落底。
  // 未加载完之前不画输入框：否则空态会先画底部输入框、加载完再跳到中间。
  const loadError = !session?.loaded && session?.error ? session.error : null;
  const entryError = bootstrapError ?? loadError;
  const booting =
    !entryError && (!activeAgentId || !session || !session.loaded);
  const entryReady = !booting && !entryError;

  const centered =
    entryReady && !isRunning && (session?.messages.length ?? 0) === 0;

  const retryEntry = () => {
    if (bootstrapError) {
      setBootstrapError(null);
      setBootstrapAttempt((n) => n + 1);
      return;
    }
    if (activeAgentId) void openAgent(activeAgentId);
  };

  const errorBanner = session?.error ? (
    <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
      {session.error}
    </div>
  ) : null;

  const entryCopy = useMemo(
    () =>
      agentEntryCopy({
        isMaster: activeAgent?.is_master ?? true,
        agentName: activeAgent?.name,
      }),
    [activeAgent?.is_master, activeAgent?.name],
  );

  // 子 Agent 空态露一行 AGENT.md 摘要：进来先知道「这件事做到哪了」。
  const agentName = activeAgent?.name;
  const isMasterAgent = activeAgent?.is_master ?? true;
  useEffect(() => {
    setAgentGist(null);
    if (!centered || !activeAgentId || isMasterAgent) return;
    let alive = true;
    void agentsApi
      .readFile(activeAgentId, "AGENT.md")
      .then((doc) => {
        if (alive) {
          setAgentGist(agentMdGist(doc.content, { exclude: agentName }));
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [centered, activeAgentId, isMasterAgent, agentName]);

  useComposerDockFlip(flipRef, centered, armToken);

  const sendPayload = async (
    text: string,
    attachments: AgentAttachment[] = [],
  ) => {
    if (!activeAgentId) return;
    setSending(true);
    setSessionError(activeAgentId, null);
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    try {
      await agentStreamManager.sendMessage(activeAgentId, text, attachments);
    } catch (err) {
      setSessionError(
        activeAgentId,
        err instanceof Error ? err.message : "发送失败",
      );
    } finally {
      setSending(false);
    }
  };

  const handleSend = async () => {
    if (!activeAgentId || !session?.loaded) return;
    const text = session?.draftInput ?? "";
    const attachments = session?.draftAttachments ?? [];
    if (!text.trim() && attachments.length === 0) return;
    // 空态发第一条才给落地动画的许可；切 Agent 不 bump，所以输入框不会乱跳。
    if (centered) setArmToken((n) => n + 1);
    await sendPayload(text, attachments);
  };

  const handleStop = async () => {
    if (!activeAgentId) return;
    await agentStreamManager.stop(activeAgentId);
  };

  // 运行中 / 有排队 / 有待答时不许改写历史：要么会让在跑的 job 打到被删的上下文上，
  // 要么会把待答卡连根拔掉。禁用之外必须给出原因，否则按钮像坏了。
  const hasPendingInteraction = (session?.messages ?? []).some(
    (m) => m.pending_interaction,
  );
  const rewindBlockedReason = isRunning
    ? "这个 Agent 正在执行，先停止再改"
    : (session?.queuedCount ?? 0) > 0
      ? "还有排队中的指令，等它跑完再改"
      : hasPendingInteraction
        ? "有一个等你回复的问题，先答完再改"
        : undefined;
  const canRewind = !rewindBlockedReason;

  const runResend = async (
    messageId: string,
    intent: ResendIntent,
  ): Promise<boolean> => {
    if (!activeAgentId || !canRewind) return false;
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    return agentStreamManager.resendFrom(activeAgentId, messageId, intent);
  };

  const addAttachment = (att: AgentAttachment) => {
    if (!activeAgentId) return;
    addDraftAttachment(activeAgentId, att);
  };

  const removeAttachment = (index: number) => {
    if (!activeAgentId) return;
    removeDraftAttachment(activeAgentId, index);
  };

  /** 示例句只填进输入框、不代发：先让人改一句，再按发送。 */
  const pickExample = (text: string) => {
    if (!activeAgentId) return;
    setDraftInput(activeAgentId, text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  };

  const headerTitle = useMemo(() => {
    if (activeAgent) return activeAgent.name;
    return paramAgentId ? "加载中…" : "主 Agent";
  }, [activeAgent, paramAgentId]);

  const openDrawer = (tab: DrawerTab = "profile") => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const modelBadge = session?.config?.model_override?.model ?? null;

  // 旧版把快捷键与路由说明收在 title 里，输入框占位只留最短一句
  const composerHint = activeAgent?.is_master
    ? `主 Agent 会直答或分流到专属 Agent（${sendOnEnter ? "Enter" : "Ctrl+Enter"} 发送）`
    : `运行中发送将自动排队（${sendOnEnter ? "Enter" : "Ctrl+Enter"} 发送）`;

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-background">
      {/* 中栏：单栏消息流 + 输入区。空态时输入区抬到中间，发出第一条后落底 */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 极轻单行上下文顶栏：当前 Agent 名 + 状态微点 + 可选模型标 + 镜像抽屉开关 */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {!isNarrow && (
              <span className="truncate text-sm font-medium text-foreground">
                {headerTitle}
              </span>
            )}
            {activeAgent?.state === "running" && (
              <Loader2
                size={13}
                className="shrink-0 animate-spin text-primary"
                aria-label="运行中"
              />
            )}
            {activeAgent?.state === "waiting_user" && (
              <span
                className="size-2 shrink-0 rounded-full bg-warning"
                title="等待你确认"
                aria-label="等待确认"
              />
            )}
            {modelBadge && activeAgentId && (
              <button
                type="button"
                onClick={() => openDrawer("config")}
                title="点击修改专属模型与配置"
                className="max-w-44 truncate rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {modelBadge}
              </button>
            )}
          </div>
          {entryReady && activeAgentId && (
            <IconButton
              size="sm"
              aria-label={drawerOpen ? "关闭活档案" : "打开活档案"}
              title={drawerOpen ? "关闭活档案" : "打开活档案与配置"}
              onClick={() =>
                drawerOpen ? setDrawerOpen(false) : openDrawer("profile")
              }
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              {drawerOpen ? (
                <PanelRightClose size={16} />
              ) : (
                <PanelRight size={16} />
              )}
            </IconButton>
          )}
        </header>

        {booting && (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            <Loader2 size={16} className="mr-2 animate-spin" />
            <span>加载中…</span>
          </div>
        )}

        {entryError && (
          <div className="flex flex-1 items-center justify-center px-4">
            <div className="w-full max-w-3xl space-y-3 text-center">
              <p className="text-sm text-destructive">{entryError}</p>
              <div className="flex justify-center gap-2">
                {paramAgentId && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => navigate("/")}
                  >
                    返回主 Agent
                  </Button>
                )}
                <Button size="sm" onClick={retryEntry}>
                  重试
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* 消息时间线：空态时整块让位给居中的输入区 */}
        {entryReady && !centered && (
          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollContainerRef}
              onScroll={handleScroll}
              className="h-full overflow-y-auto px-4 pb-6 pt-4"
            >
              <div className="mx-auto max-w-3xl space-y-6">
                {session?.messages.map((msg, idx) => {
                  const messages = session.messages;
                  const trailingCount = messages.length - idx - 1;
                  return (
                    <MessageRow
                      key={msg.id}
                      agentId={activeAgentId ?? ""}
                      message={msg}
                      isStreaming={session.streamingMessageId === msg.id}
                      trailingCount={trailingCount}
                      canRewind={canRewind}
                      blockedReason={rewindBlockedReason}
                      sendOnEnter={sendOnEnter}
                      onResend={(content, attachments) =>
                        runResend(msg.id, {
                          mode: "replace",
                          content,
                          attachments,
                        })
                      }
                      onRegenerate={() =>
                        runResend(msg.id, { mode: "regenerate" })
                      }
                    />
                  );
                })}
                {errorBanner}
                <div ref={bottomRef} />
              </div>
            </div>

            {showScrollBottom && messageCount > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => scrollToBottom("smooth")}
                  className="pointer-events-auto rounded-full bg-card shadow-sm"
                >
                  <ArrowDown size={14} />
                  <span>回到底部</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {/* 输入区：同一张卡片。空态居中，首条消息发出后由 FLIP 落到底栏 */}
        {entryReady && (
          <div
            className={cn(
              "px-4",
              centered
                ? "flex flex-1 flex-col justify-center pb-[6vh]"
                : "shrink-0 pb-4 pt-2",
            )}
          >
            <div className="mx-auto w-full max-w-3xl">
              {centered && (
                <div className="mb-4 space-y-1.5 text-center">
                  {/* 不是页头：页面标题在上方窗口栏/侧栏已经点名，这里只是一句开口邀请 */}
                  <p className="text-xl font-medium text-foreground">
                    {entryCopy.greeting}
                  </p>
                  {agentGist && (
                    <p className="mx-auto max-w-xl truncate text-xs text-muted-foreground">
                      {agentGist}
                    </p>
                  )}
                </div>
              )}

              {centered && errorBanner && (
                <div className="mb-3">{errorBanner}</div>
              )}

              <div ref={flipRef}>
                <Composer
                  draft={draft}
                  attachments={draftAttachments}
                  isRunning={isRunning}
                  sending={sending}
                  queuedCount={session?.queuedCount ?? 0}
                  sendOnEnter={sendOnEnter}
                  placeholder={
                    centered ? "说一句话，或把文件拖进来…" : "输入消息…"
                  }
                  hint={composerHint}
                  inputRef={textareaRef}
                  offlineReason={offlineReason}
                  onDraftChange={(text) =>
                    activeAgentId && setDraftInput(activeAgentId, text)
                  }
                  onAddAttachment={addAttachment}
                  onRemoveAttachment={removeAttachment}
                  onSend={() => void handleSend()}
                  onStop={() => void handleStop()}
                  onError={(message) =>
                    activeAgentId && setSessionError(activeAgentId, message)
                  }
                />
              </div>

              {centered && (
                <>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    {entryCopy.examples.map((example) => (
                      <Button
                        key={example}
                        size="sm"
                        variant="outline"
                        onClick={() => pickExample(example)}
                      >
                        {example}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-3 text-center text-xs text-muted-foreground">
                    {entryCopy.hint} · @ 引用文件 · 拖入附件
                  </p>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 右栏：可折叠活档案抽屉 */}
      {drawerOpen && entryReady && activeAgentId && (
        <AgentProfileDrawer
          agentId={activeAgentId}
          agentName={headerTitle}
          isMaster={activeAgent?.is_master ?? false}
          agentState={activeAgent?.state ?? "idle"}
          agentUpdatedAt={activeAgent?.updated_at ?? ""}
          agentConfig={session?.config ?? null}
          isNarrow={isNarrow}
          initialTab={drawerTab}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
