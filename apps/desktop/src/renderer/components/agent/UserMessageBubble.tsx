import { Button, Textarea } from "@/components/ui";
import {
  MESSAGE_ACTION_REVEAL_CLASS,
  USER_MESSAGE_CHROME_OVERLAY_CLASS,
} from "@/lib/messageActionReveal";
import { cn } from "@/lib/utils";
import type { AgentAttachment, AgentMessage } from "@/services/agents";
import { Check, Copy, Pencil, Sparkles, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

/** 气泡内编辑框跟着内容长，到顶就滚（与输入区同一档高度）。 */
const MAX_EDIT_PX = 160;

/**
 * 「改写历史」的确认条：编辑重发与重新生成共用。
 *
 * 它只在一件事上说清楚——后面那些消息会真的消失，而**已经发生的事不会**。
 * 用户点过一次就不再追问，所以文案必须一次把边界交代完。
 */
export function RewindConfirm({
  count,
  busy,
  onCancel,
  onConfirm,
}: {
  count: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
      <p>
        <span className="text-foreground">重发会作废后面 {count} 条消息</span>
        ，且不能撤销。只改对话记录：已写入的文件、已跑的命令、已派的 Agent
        都不会撤销，AGENT.md 与记忆也不回退。
      </p>
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button size="sm" onClick={onConfirm} disabled={busy}>
          {busy ? "重发中…" : "确认重发"}
        </Button>
      </div>
    </div>
  );
}

export interface UserMessageBubbleProps {
  message: AgentMessage;
  /** 这条消息之后还有几条；>0 才拦一道确认。 */
  trailingCount: number;
  /** 运行中 / 有排队 / 有待答时一律不许改写历史。 */
  canRewind: boolean;
  /** 不可用时的原因，落在按钮 title 上——禁用必须解释自己。 */
  blockedReason?: string;
  sendOnEnter: boolean;
  /** 真正重发；返回 false 表示没发出去，编辑态留着不丢草稿。 */
  onResend: (
    content: string,
    attachments: AgentAttachment[],
  ) => Promise<boolean>;
}

/**
 * 用户消息气泡。悬停露「复制 / 编辑」，编辑就地展开：原文与附件原样带出，
 * 重发前若后面还有消息，先确认一次。
 */
export function UserMessageBubble({
  message,
  trailingCount,
  canRewind,
  blockedReason,
  sendOnEnter,
  onResend,
}: UserMessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [attachments, setAttachments] = useState<AgentAttachment[]>(
    message.attachments,
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: draft 只是重新量高度的触发
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_EDIT_PX)}px`;
  }, [draft, editing]);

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

  const openEditor = () => {
    setDraft(message.content);
    setAttachments(message.attachments);
    setConfirming(false);
    setEditing(true);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const closeEditor = () => {
    if (busy) return;
    setEditing(false);
    setConfirming(false);
  };

  const canSubmit = draft.trim().length > 0 || attachments.length > 0;

  const submit = async () => {
    if (busy || !canSubmit) return;
    setBusy(true);
    try {
      const ok = await onResend(draft, attachments);
      if (ok) {
        setEditing(false);
        setConfirming(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const requestSubmit = () => {
    // 后面没东西就直接发；有东西先把「会作废」摆到眼前。
    if (trailingCount > 0) setConfirming(true);
    else void submit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeEditor();
      return;
    }
    const submitKey = sendOnEnter
      ? e.key === "Enter" && !e.shiftKey
      : e.key === "Enter" && (e.ctrlKey || e.metaKey);
    if (submitKey) {
      e.preventDefault();
      requestSubmit();
    }
  };

  return (
    <div className="group relative flex justify-end">
      <div
        className={cn(
          "space-y-2 rounded-xl bg-muted px-4 py-3 text-sm text-foreground",
          editing ? "w-full max-w-full" : "max-w-[85%]",
        )}
      >
        {message.source === "master" && !editing && (
          <div className="flex items-center gap-1.5 text-xs text-primary">
            <Sparkles size={12} />
            <span>来自主 Agent 派发</span>
          </div>
        )}

        {editing ? (
          <>
            <Textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              aria-label="编辑消息"
              rows={1}
              className="max-h-40 resize-none border-0 bg-transparent px-0 py-0 text-sm shadow-none focus-visible:ring-0"
            />
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <span
                    key={`${att.path}-${idx}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1 text-xs text-foreground"
                  >
                    {att.preview_url && (
                      <img
                        src={att.preview_url}
                        alt={att.name}
                        className="h-8 w-8 rounded-lg object-cover"
                      />
                    )}
                    <span className="max-w-48 truncate">{att.name}</span>
                    <button
                      type="button"
                      aria-label={`移除 ${att.name}`}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {confirming ? (
              <RewindConfirm
                count={trailingCount}
                busy={busy}
                onCancel={() => setConfirming(false)}
                onConfirm={() => void submit()}
              />
            ) : (
              <div className="flex items-center justify-end gap-2">
                <span className="mr-auto text-xs text-muted-foreground">
                  Esc 取消 · {sendOnEnter ? "Enter 重发" : "Ctrl+Enter 重发"}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={closeEditor}
                  disabled={busy}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  onClick={requestSubmit}
                  disabled={busy || !canSubmit}
                >
                  重发
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="whitespace-pre-wrap break-words">
              {message.content}
            </div>
            {message.attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {message.attachments.map((att, idx) =>
                  att.preview_url ? (
                    <div
                      key={`${att.path}-${idx}`}
                      className="flex items-center gap-2 rounded-lg border border-border bg-card p-1 pr-2"
                    >
                      <img
                        src={att.preview_url}
                        alt={att.name}
                        className="h-8 w-8 rounded-lg object-cover"
                      />
                      <span className="max-w-36 truncate text-xs text-foreground">
                        {att.name}
                      </span>
                    </div>
                  ) : (
                    <span
                      key={`${att.path}-${idx}`}
                      className="inline-flex max-w-48 items-center rounded-lg border border-border bg-card px-2 py-1 text-xs text-foreground"
                    >
                      <span className="truncate">{att.name}</span>
                    </span>
                  ),
                )}
              </div>
            )}
          </>
        )}
      </div>

      {!editing && (
        <div
          className={cn(
            USER_MESSAGE_CHROME_OVERLAY_CLASS,
            MESSAGE_ACTION_REVEAL_CLASS,
          )}
        >
          <div className="flex items-center justify-end gap-1">
            {message.content.trim().length > 0 && (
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
            <Button
              size="sm"
              variant="ghost"
              onClick={openEditor}
              disabled={!canRewind}
              title={canRewind ? "改这句话再重发" : blockedReason}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Pencil size={13} />
              <span>编辑</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
