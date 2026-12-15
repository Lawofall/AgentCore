import { IconButton, Textarea } from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  type MentionEntry,
  type MentionTrigger,
  applyMention,
  filterMentionEntries,
  loadWorkspaceMentionIndex,
  mentionQueryAt,
} from "@/lib/workspaceMention";
import { type AgentAttachment, agentsApi } from "@/services/agents";
import {
  FileText,
  Loader2,
  Plus,
  Send,
  Square,
  WifiOff,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** Textarea grows with the draft up to this height, then scrolls. */
const MAX_TEXTAREA_PX = 160;

export interface ComposerProps {
  draft: string;
  attachments: AgentAttachment[];
  isRunning: boolean;
  sending: boolean;
  queuedCount: number;
  sendOnEnter: boolean;
  placeholder: string;
  /** Hover title on the send button — the one place the queue semantics live. */
  hint?: string;
  /** Lets the caller focus the input (示例句 selected, shortcut pressed). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Non-null while the backend is unreachable; only this state occupies the entry. */
  offlineReason?: string | null;
  onDraftChange: (text: string) => void;
  onAddAttachment: (att: AgentAttachment) => void;
  onRemoveAttachment: (index: number) => void;
  onSend: () => void;
  onStop: () => void;
  onError?: (message: string) => void;
}

/** 引用面板右列的「它在哪个目录」；根目录下的文件不重复写「根」。 */
function mentionDirOf(relPath: string): string {
  const cut = relPath.lastIndexOf("/");
  return cut > 0 ? relPath.slice(0, cut) : "";
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取附件失败"));
    reader.readAsDataURL(file);
  });
}

/**
 * 对话入口本体：一个卡片，左「＋」带料、中间一句话、右发送/停止。
 *
 * 它同时是空态居中入口与发送后的底部输入区 —— 同一个元素，只换外面的落点，
 * 所以首条消息发出时能靠 FLIP（`useComposerDockFlip`）滑下去而不是重挂载。
 */
export function Composer({
  draft,
  attachments,
  isRunning,
  sending,
  queuedCount,
  sendOnEnter,
  placeholder,
  hint,
  inputRef,
  offlineReason,
  onDraftChange,
  onAddAttachment,
  onRemoveAttachment,
  onSend,
  onStop,
  onError,
}: ComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const textareaRef = inputRef ?? internalRef;

  // 草稿一变就重新量高度（`draft` 只用于触发，读取的是 DOM 自身）。
  // biome-ignore lint/correctness/useExhaustiveDependencies: draft is the re-measure trigger
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }, [draft, textareaRef]);

  const canSend =
    !sending && (draft.trim().length > 0 || attachments.length > 0);

  // ---- `@` 引用：把工作目录里的文件带进这句话 ----
  const [mention, setMention] = useState<MentionTrigger | null>(null);
  const [mentionIndex, setMentionIndex] = useState<MentionEntry[] | null>(null);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionActive, setMentionActive] = useState(0);
  const mentionMatches = useMemo(
    () =>
      mention && mentionIndex
        ? filterMentionEntries(mentionIndex, mention.query)
        : [],
    [mention, mentionIndex],
  );

  /** 光标挪动/打字后重算 `@` 触发；首次触发时才去读工作目录（一次，带上限）。 */
  const syncMention = () => {
    const el = textareaRef.current;
    if (!el) return;
    const next = mentionQueryAt(el.value, el.selectionStart ?? el.value.length);
    setMention(next);
    setMentionActive(0);
    if (next && mentionIndex === null && !mentionLoading) {
      setMentionLoading(true);
      void loadWorkspaceMentionIndex(agentsApi.listWorkspace)
        .then(setMentionIndex)
        .catch(() => setMentionIndex([]))
        .finally(() => setMentionLoading(false));
    }
  };

  const selectMention = (entry: MentionEntry) => {
    const el = textareaRef.current;
    if (!el || !mention) return;
    const { text, caret } = applyMention(el.value, mention, entry);
    setMention(null);
    onDraftChange(text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const uploadFile = async (file: File) => {
    const isImage = file.type.startsWith("image/");
    const nativePath = (file as File & { path?: string }).path;
    try {
      if (nativePath) {
        const previewUrl = isImage
          ? await readDataUrl(file).catch(() => undefined)
          : undefined;
        onAddAttachment({
          name: file.name,
          path: nativePath,
          size_bytes: file.size,
          mime_type: file.type || null,
          preview_url: previewUrl,
        });
        return;
      }
      const base64 = await readDataUrl(file);
      const uploaded = await agentsApi.uploadAttachment({
        name: file.name || "pasted.png",
        content_base64: base64,
        mime_type: file.type || null,
      });
      onAddAttachment({
        name: uploaded.name,
        path: uploaded.path,
        size_bytes: uploaded.size_bytes,
        mime_type: uploaded.mime_type,
        preview_url: isImage ? base64 : undefined,
      });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "添加附件失败");
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    // 引用面板开着时，方向键/Enter 归面板，别让 Enter 顺手把消息发出去。
    if (mention) {
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
      if (mentionMatches.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setMentionActive((i) => (i + 1) % mentionMatches.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setMentionActive(
            (i) => (i - 1 + mentionMatches.length) % mentionMatches.length,
          );
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          selectMention(mentionMatches[mentionActive] ?? mentionMatches[0]);
          return;
        }
      }
    }
    if (sendOnEnter) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (canSend) onSend();
      }
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (canSend) onSend();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    for (const f of files) void uploadFile(f);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    for (const f of Array.from(e.dataTransfer?.files ?? [])) {
      void uploadFile(f);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="space-y-2"
    >
      {offlineReason && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <WifiOff size={12} className="shrink-0" />
          <span className="truncate">
            连不上服务器{offlineReason ? ` · ${offlineReason}` : ""}
          </span>
        </div>
      )}

      {queuedCount > 0 && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 size={12} className="shrink-0 animate-spin text-primary" />
          <span>队列中还有 {queuedCount} 条指令等待按序执行</span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((att, idx) => (
            <span
              key={`${att.path}-${idx}`}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted px-2 py-1 text-xs text-foreground"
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
                onClick={() => onRemoveAttachment(idx)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div
        className={cn(
          "relative flex items-end gap-1 rounded-xl border bg-card px-2 py-1 shadow-sm transition-colors",
          dragging ? "border-primary ring-2 ring-primary/40" : "border-border",
        )}
      >
        {mention && (
          <div className="absolute bottom-full left-0 right-0 z-20 mb-1.5 overflow-hidden rounded-xl border border-border bg-card shadow-overlay">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
              <span>引用工作目录文件</span>
              <span className="shrink-0 text-muted-foreground/70">
                ↑↓ 选择 · Enter 插入 · Esc 关闭
              </span>
            </div>
            {mentionLoading ? (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                正在读取工作目录…
              </div>
            ) : mentionMatches.length === 0 ? (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                {mentionIndex && mentionIndex.length > 0
                  ? "工作目录里没有匹配的文件"
                  : "工作目录还是空的"}
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto py-1">
                {mentionMatches.map((entry, index) => (
                  <button
                    key={entry.relPath}
                    type="button"
                    aria-current={index === mentionActive ? "true" : undefined}
                    onMouseEnter={() => setMentionActive(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectMention(entry)}
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm",
                      index === mentionActive
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <FileText size={13} className="shrink-0" />
                    <span className="truncate">{entry.name}</span>
                    <span className="ml-auto max-w-[45%] truncate text-xs text-muted-foreground/70">
                      {mentionDirOf(entry.relPath)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            for (const f of Array.from(e.target.files ?? [])) {
              void uploadFile(f);
            }
            e.target.value = "";
          }}
        />
        <div className="flex shrink-0 items-center pb-0.5">
          <IconButton
            size="md"
            aria-label="添加"
            title="添加文件、文件夹或引用"
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus size={16} />
          </IconButton>
        </div>
        <Textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => {
            onDraftChange(e.target.value);
            syncMention();
          }}
          onSelect={syncMention}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={dragging ? "松开即可添加文件…" : placeholder}
          title={hint}
          aria-label="消息输入"
          rows={1}
          className="max-h-40 flex-1 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none focus-visible:ring-0"
        />
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          {isRunning && (
            <IconButton
              tone="inverse"
              aria-label="停止生成"
              title="停止生成"
              onClick={onStop}
              className="touch-target"
            >
              <Square size={16} />
            </IconButton>
          )}
          {(!isRunning || canSend) && (
            <IconButton
              tone={canSend ? "inverse" : "muted"}
              disabled={!canSend}
              aria-label={isRunning ? "加入执行队列" : "发送"}
              title={isRunning ? hint : "发送"}
              onClick={onSend}
              className="touch-target"
            >
              {sending ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Send size={16} />
              )}
            </IconButton>
          )}
        </div>
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-card/80 text-sm font-medium text-primary">
            拖放文件以添加为附件
          </div>
        )}
      </div>
    </div>
  );
}
