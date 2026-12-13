import { Button } from "@/components/ui";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { getConversations } from "@/hooks/useConversations";
import { getFolders } from "@/hooks/useFolders";
import {
  WORKSPACE_BINDING_CHANGED,
  localPickerFailureCopy,
} from "@/lib/bindLocalFolder";
import { hasLocalFiles } from "@/lib/capabilities";
import { notifyActionError } from "@/lib/toast";
import {
  type EffectiveWorkspace,
  formatWorkspaceChipLabel,
  localRootNeedsRelocate,
  resolveEffectiveWorkspace,
} from "@/lib/workspaceEffectiveMode";
import {
  mergeBackToLanding,
  peekMergeLanding,
  registerMergeLanding,
} from "@/services/cloudDeskExit";
import { clearSidecarHealth } from "@/services/sidecarHealth";
import {
  type WorkspaceBinding,
  bindLocalWorkspace,
  getWorkspaceBinding,
} from "@/services/workspaceBinding";
import type { FsRoot } from "@shared/ipc-contract";
import {
  AlertTriangle,
  ChevronDown,
  Cloud,
  FolderInput,
  HardDrive,
  Loader2,
  MapPin,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * Shared workspace mode control — status for established chats (project inherit /
 * bare scratch). 出生定终身：不改当前会话 folder。§五：云会话不再主推打开本地 /
 * 绑定本机。云桌合回主入口见 §7.6。
 */

export interface WorkspaceModeState {
  binding: WorkspaceBinding;
  roots: FsRoot[];
  effective: EffectiveWorkspace;
  refresh: () => Promise<void>;
}

export function useWorkspaceModeState(
  conversationId: string | null,
): WorkspaceModeState | null {
  const [binding, setBinding] = useState<WorkspaceBinding | null>(null);
  const [roots, setRoots] = useState<FsRoot[]>([]);
  const [containerRootId, setContainerRootId] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  // Track which conversation the in-memory binding belongs to. When the id
  // changes, clear synchronously during render so consumers never see the prior
  // session's effective.rootId (composer Git chip flash) before refresh resolves.
  const [boundConversationId, setBoundConversationId] =
    useState(conversationId);
  if (conversationId !== boundConversationId) {
    setBoundConversationId(conversationId);
    setBinding(null);
    setContainerRootId(null);
    setFolderName(null);
    setRoots([]);
  }

  // Guard in-flight refresh: a slow getWorkspaceBinding for conv A must not
  // write back after the user has already switched to conv B, and must not
  // setState after unmount (jsdom teardown then throws `window is not defined`).
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fsApi = typeof window !== "undefined" ? window.fsApi : undefined;

  const loadRoots = useCallback(
    (): Promise<FsRoot[]> => fsApi?.listRoots() ?? Promise.resolve([]),
    [fsApi],
  );

  const refresh = useCallback(async () => {
    if (!conversationId || !mountedRef.current) return;
    const forId = conversationId;
    const conv = getConversations().find((c) => c.id === forId) ?? null;
    if (!mountedRef.current || conversationIdRef.current !== forId) return;
    setContainerRootId(conv?.localContainerRootId ?? null);
    const folder = conv?.folderId
      ? (getFolders().find((f) => f.id === conv.folderId) ?? null)
      : null;
    setFolderName(folder?.name ?? null);
    try {
      const [b, r] = await Promise.all([
        getWorkspaceBinding(forId, { fresh: true }),
        loadRoots(),
      ]);
      if (!mountedRef.current || conversationIdRef.current !== forId) return;
      setBinding(b);
      setRoots(r);
    } catch {
      if (!mountedRef.current || conversationIdRef.current !== forId) return;
      setBinding(null);
    }
  }, [conversationId, loadRoots]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!conversationId) return;
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ conversationId?: string }>).detail;
      if (detail?.conversationId === conversationId) void refresh();
    };
    window.addEventListener(WORKSPACE_BINDING_CHANGED, onChanged);
    return () =>
      window.removeEventListener(WORKSPACE_BINDING_CHANGED, onChanged);
  }, [conversationId, refresh]);

  const effective = useMemo(
    () =>
      resolveEffectiveWorkspace({
        binding,
        localContainerRootId: containerRootId,
        roots,
        folderName,
      }),
    [binding, containerRootId, roots, folderName],
  );

  if (!conversationId || !binding) return null;

  return {
    binding,
    roots,
    effective,
    refresh,
  };
}

/** Compact trigger used by the dock bar and composer chip. */
export function WorkspaceModeTrigger({
  effective,
  className = "",
  chevron = true,
}: {
  effective: EffectiveWorkspace;
  className?: string;
  chevron?: boolean;
}) {
  const { isLocal } = effective;
  const needsRelocate = localRootNeedsRelocate(effective);
  const label = formatWorkspaceChipLabel(effective);
  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1.5 overflow-hidden ${className}`}
    >
      {needsRelocate ? (
        <AlertTriangle size={13} className="shrink-0 text-muted-foreground" />
      ) : isLocal ? (
        <HardDrive size={13} className="shrink-0 text-primary" />
      ) : (
        <Cloud size={13} className="shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 truncate">{label}</span>
      {chevron && (
        <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
      )}
    </span>
  );
}

/** Status + cloud Diff 合回（无 mode=local create）。 */
export function WorkspaceModeMenu({
  state,
  conversationId,
  onActionDone,
}: {
  state: WorkspaceModeState;
  conversationId?: string;
  onActionDone?: () => void;
}) {
  const { effective, roots, refresh } = state;
  const { isLocal, rootName, viaFolder, folderName } = effective;
  const needsRelocate = localRootNeedsRelocate(effective);
  const desktop = hasLocalFiles();
  const [exitBusy, setExitBusy] = useState(false);

  const title = viaFolder
    ? folderName
      ? `文件夹 · ${folderName}`
      : "文件夹工作区"
    : isLocal
      ? "本地对话"
      : "云端对话";

  const subtitle = isLocal
    ? needsRelocate
      ? "文件夹找不到"
      : rootName
        ? viaFolder
          ? `本机路径 · ${rootName}`
          : `默认容器 · ${rootName}`
        : "本地对话"
    : viaFolder
      ? "云端文件夹"
      : "云端对话";

  const landing =
    !isLocal && conversationId ? peekMergeLanding(conversationId, roots) : null;
  const mergeHint =
    landing && !landing.missing
      ? `Diff 勾选写入「${landing.rootName ?? "已登记目录"}」；冲突默认保留本机`
      : landing?.missing
        ? "原目录已失效，合回时会重新询问"
        : "Diff 勾选写入；首次会询问落点，冲突默认保留本机";

  const runExit = async (fn: () => Promise<unknown>) => {
    if (exitBusy) return;
    setExitBusy(true);
    try {
      await fn();
      await refresh();
    } finally {
      setExitBusy(false);
    }
  };

  const onRegisterLanding = () => {
    if (!conversationId) return;
    void runExit(async () => {
      const result = await registerMergeLanding(conversationId);
      if (!result.ok && result.reason === "error") {
        notifyActionError(
          "登记合回落点失败",
          new Error(result.message ?? "登记失败"),
        );
      }
    });
  };

  const onMergeBack = () => {
    if (!conversationId) return;
    onActionDone?.();
    void runExit(async () => {
      await mergeBackToLanding(conversationId, roots);
    });
  };

  const onRelocateFolder = () => {
    if (!conversationId || !desktop) return;
    const rootId = effective.rootId;
    void runExit(async () => {
      const fsApi = window.fsApi;
      if (!fsApi?.relocateRoot && !fsApi?.addRoot) {
        const copy = localPickerFailureCopy("unavailable");
        notifyActionError(copy.title, copy.detail);
        return;
      }
      const listed = rootId ? roots.find((r) => r.id === rootId) : undefined;
      try {
        const result = listed
          ? await fsApi.relocateRoot(listed.id)
          : await fsApi.addRoot();
        if (!result.ok) {
          if (result.reason === "cancelled") return;
          const copy = localPickerFailureCopy(result.reason, result.message);
          notifyActionError(copy.title, copy.detail);
          return;
        }
        if (!listed) {
          await bindLocalWorkspace(conversationId, result.root.id);
        }
        clearSidecarHealth();
        window.dispatchEvent(
          new CustomEvent(WORKSPACE_BINDING_CHANGED, {
            detail: { conversationId },
          }),
        );
        onActionDone?.();
      } catch (err) {
        notifyActionError("重新选择文件夹失败", err);
      }
    });
  };

  const anyBusy = exitBusy;
  const showActions =
    needsRelocate ||
    (!isLocal && Boolean(desktop && conversationId)) ||
    exitBusy;

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span
          className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
            isLocal
              ? "bg-primary/10 text-primary"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {isLocal ? <HardDrive size={15} /> : <Cloud size={15} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-foreground">
            {title}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {subtitle}
          </div>
        </div>
      </div>

      {showActions ? (
        <div className="p-1.5">
          {needsRelocate ? (
            <>
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
                这个文件夹已经不在这台电脑上（改名、移动或删除）。请重新选择它所在的位置。
              </p>
              <ModeAction
                icon={<FolderInput size={14} />}
                label="重新选择文件夹"
                hint="选择它现在所在的位置"
                onClick={onRelocateFolder}
                disabled={anyBusy}
              />
            </>
          ) : !isLocal && desktop && conversationId ? (
            <>
              {/* §7.6 云桌→本机：芯片只留 Diff 合回；首次询问落点，已登记可更换。 */}
              <ModeAction
                icon={<FolderInput size={14} />}
                label="合回到本机"
                hint={mergeHint}
                onClick={onMergeBack}
                disabled={anyBusy}
              />
              {landing && !landing.missing ? (
                <ModeAction
                  icon={<MapPin size={14} />}
                  label="更换合回落点"
                  hint={`当前 · ${landing.rootName ?? "已登记目录"}`}
                  onClick={onRegisterLanding}
                  disabled={anyBusy}
                />
              ) : null}
            </>
          ) : null}

          {exitBusy ? (
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              处理中…
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ModeAction({
  icon,
  label,
  hint,
  onClick,
  disabled,
  pressed,
  ariaLabel,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  ariaLabel?: string;
}) {
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className={`h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-xs font-medium ${
        pressed
          ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
          : ""
      }`}
      icon={
        <span
          className={`flex w-4 shrink-0 justify-center ${
            pressed ? "text-primary" : "text-muted-foreground"
          }`}
        >
          {icon}
        </span>
      }
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? (
          <span
            className={`block truncate text-xs font-normal ${
              pressed ? "text-primary/80" : "text-muted-foreground"
            }`}
          >
            {hint}
          </span>
        ) : null}
      </span>
    </Button>
  );
}

/** Full control: trigger + shared popover (dock mode bar). */
export function WorkspaceModeControl({
  conversationId,
  triggerClassName,
}: {
  conversationId: string;
  triggerClassName?: string;
}) {
  const state = useWorkspaceModeState(conversationId);
  const [pop, setPop] = useState(false);

  if (!state) return null;

  return (
    <Popover open={pop} onOpenChange={setPop}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className={
            triggerClassName ??
            `h-auto min-w-0 shrink gap-1.5 overflow-hidden px-2 py-1 text-xs font-medium ${
              localRootNeedsRelocate(state.effective)
                ? "text-muted-foreground"
                : "text-foreground"
            }`
          }
        >
          <WorkspaceModeTrigger effective={state.effective} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <WorkspaceModeMenu
          state={state}
          conversationId={conversationId}
          onActionDone={() => setPop(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
