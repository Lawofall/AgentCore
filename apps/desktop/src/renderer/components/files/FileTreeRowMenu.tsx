import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import type { FileNode, FileSource } from "@/lib/fileSource";
import {
  canOpenPathWithOsDefaultApp,
  downloadSaveName,
} from "@/lib/fileSource";
import {
  canExportMarkdown,
  exportWorkspaceMarkdown,
} from "@/lib/markdownExport";
import { notifyActionError } from "@/lib/toast";
import { openShellAtWorkspacePath } from "@/services/terminalActions";
import {
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FilePlus,
  FileText,
  FileType,
  FolderPlus,
  FolderSearch,
  Pencil,
  Scissors,
  SlidersHorizontal,
  Terminal,
  Trash2,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { ExportMarkdownDialog } from "./ExportMarkdownDialog";
import type { FileTreeRowProps } from "./FileTreeRow";
import type { BatchMenuActions } from "./fileTreeTypes";

/**
 * 多选选区的右键菜单：只列对**整批**说得通的动作。
 *
 * 不出现「重命名 / 新建 / 打开」——它们对 N 项没有意义；也不出现「移动到…」——批量移动沿用
 * 「剪切 → 到目标文件夹粘贴」，不为它另造一套目标选择面。调用方保证至少有一项可用（否则不
 * 传 `batch`），故这里不会渲染出空菜单。
 */
function BatchMenu({
  batch,
  source,
}: { batch: BatchMenuActions; source: FileSource }) {
  return (
    <ContextMenuContent>
      {source.caps.transfer &&
        source.download &&
        batch.downloadableCount > 0 && (
          <ContextMenuItem onSelect={batch.onDownload}>
            <Download size={14} className="shrink-0" />
            <span className="flex-1 truncate">
              下载 {batch.downloadableCount} 项
            </span>
          </ContextMenuItem>
        )}
      {source.caps.edit && (
        <>
          <ContextMenuItem onSelect={batch.onCut}>
            <Scissors size={14} className="shrink-0" />
            <span className="flex-1 truncate">剪切 {batch.count} 项</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="danger" onSelect={batch.onDelete}>
            <Trash2 size={14} className="shrink-0" />
            <span className="flex-1 truncate">删除 {batch.count} 项</span>
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}

/** The shared right-click menu for a file/folder row. */
export function FileTreeRowMenu({
  node,
  source,
  hasClipboard,
  batch,
  onContextCreate,
  onStartRename,
  onDelete,
  onOpenFile,
  onCopy,
  onCut,
  onPaste,
  onReloadDir: _onReloadDir,
}: {
  node: FileNode;
  source: FileSource;
  batch: BatchMenuActions | null;
} & Pick<
  FileTreeRowProps,
  | "hasClipboard"
  | "onContextCreate"
  | "onStartRename"
  | "onDelete"
  | "onOpenFile"
  | "onCopy"
  | "onCut"
  | "onPaste"
  | "onReloadDir"
>) {
  const [exportOpen, setExportOpen] = useState(false);
  if (batch) return <BatchMenu batch={batch} source={source} />;
  // 系统集成项只在源实现了对应方法时出现（reveal / 终端仅本地源有）——靠「方法是否存在」
  // 门控，组件内不按源 if 分支。「用默认程序打开」两源都有，另过源自己的谓词（云端只放行
  // 安全白名单内的类型），仅给文件（对目录而言就是再次定位，与 reveal 重复）。
  const canReveal = !!source.revealInOsFileManager;
  const canOpenShell = !!source.openShellAtPath;
  const canOpenExternal =
    !node.isDir && canOpenPathWithOsDefaultApp(source, node.path);
  const hasOsGroup = canReveal || canOpenShell || canOpenExternal;
  // 复制走可选 copy（本地 IPC / 云端 REST）；剪切走必备 move；粘贴仅文件夹行 +
  // 剪贴板非空时出现（粘贴进该文件夹）。
  const canCopy = !!source.copy;

  const reveal = async () => {
    try {
      await source.revealInOsFileManager?.(node.path);
    } catch (e) {
      notifyActionError("无法在资源管理器中显示", e);
    }
  };
  const openShell = async () => {
    await openShellAtWorkspacePath(source, node.path, node.isDir);
  };
  const openExternal = async () => {
    try {
      await source.openWithOsDefaultApp?.(node.path);
    } catch (e) {
      notifyActionError("无法用默认程序打开", e);
    }
  };

  // 一级只留「看和拿」（打开 / 下载 / 导出 / 在本机打开），动手类收进「整理」子菜单——
  // 不是删能力，是把低频动作从和「打开」平级的位置挪开。`caps.edit === false`（如共享空间
  // 只读）整组不出；单文件下载只靠 `caps.transfer`。系统集成三项归成一个子菜单：对「把产物
  // 拿走」的人来说它们是同一件事。
  const canMutate = source.caps.edit;
  const canDownload = source.caps.transfer && !!source.download && !node.isDir;
  const canExport = canMutate && canExportMarkdown(source, node.path);
  const downloadItem = canDownload ? (
    <ContextMenuItem
      onSelect={() =>
        void source
          .download?.(node.path, downloadSaveName(node.path, node.isDir), {
            isDir: node.isDir,
          })
          .catch((e) => notifyActionError("下载失败", e))
      }
    >
      <Download size={14} className="shrink-0" />
      <span className="flex-1 truncate">下载</span>
    </ContextMenuItem>
  ) : null;
  const openItem = node.isDir ? null : (
    <ContextMenuItem onSelect={() => onOpenFile(node.path, node.name)}>
      <FileText size={14} className="shrink-0" />
      <span className="flex-1 truncate">打开</span>
    </ContextMenuItem>
  );
  const exportItem = canExport ? (
    <ContextMenuItem
      onSelect={() => {
        // 菜单先关再出弹窗，避免两层 modal 抢 pointer-events。
        window.setTimeout(() => setExportOpen(true), 0);
      }}
    >
      <FileType size={14} className="shrink-0" />
      <span className="flex-1 truncate">导出</span>
    </ContextMenuItem>
  ) : null;

  /** 「整理」按段装：建 → 粘贴 → 复制/剪切 → 改名/删除。空段不占位，分隔线只落在两段之间。 */
  const manageSections: ReactNode[] = [];
  const pushSection = (key: string, section: ReactNode) => {
    manageSections.push(
      <Fragment key={key}>
        {manageSections.length > 0 && <ContextMenuSeparator />}
        {section}
      </Fragment>,
    );
  };
  if (node.isDir && canMutate) {
    pushSection(
      "create",
      <>
        <ContextMenuItem onSelect={() => onContextCreate(node.path, "file")}>
          <FilePlus size={14} className="shrink-0" />
          <span className="flex-1 truncate">新建文件</span>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => onContextCreate(node.path, "dir")}>
          <FolderPlus size={14} className="shrink-0" />
          <span className="flex-1 truncate">新建子文件夹</span>
        </ContextMenuItem>
      </>,
    );
  }
  if (node.isDir && hasClipboard) {
    pushSection(
      "paste",
      <ContextMenuItem onSelect={() => onPaste(node.path)}>
        <ClipboardPaste size={14} className="shrink-0" />
        <span className="flex-1 truncate">粘贴到此文件夹</span>
      </ContextMenuItem>,
    );
  }
  if (canMutate) {
    pushSection(
      "clipboard",
      <>
        {canCopy && (
          <ContextMenuItem onSelect={() => onCopy([node.path])}>
            <Copy size={14} className="shrink-0" />
            <span className="flex-1 truncate">复制</span>
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => onCut([node.path])}>
          <Scissors size={14} className="shrink-0" />
          <span className="flex-1 truncate">剪切</span>
        </ContextMenuItem>
      </>,
    );
    pushSection(
      "rename-delete",
      <>
        <ContextMenuItem onSelect={() => onStartRename(node.path)}>
          <Pencil size={14} className="shrink-0" />
          <span className="flex-1 truncate">重命名</span>
        </ContextMenuItem>
        <ContextMenuItem variant="danger" onSelect={() => void onDelete(node)}>
          <Trash2 size={14} className="shrink-0" />
          <span className="flex-1 truncate">删除</span>
        </ContextMenuItem>
      </>,
    );
  }

  return (
    <>
      <ContextMenuContent>
        {openItem}
        {downloadItem}
        {exportItem}
        {hasOsGroup && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <ExternalLink size={14} className="shrink-0" />
              <span className="flex-1 truncate">在本机打开</span>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {canOpenExternal && (
                <ContextMenuItem onSelect={() => void openExternal()}>
                  <ExternalLink size={14} className="shrink-0" />
                  <span className="flex-1 truncate">用默认程序打开</span>
                </ContextMenuItem>
              )}
              {canReveal && (
                <ContextMenuItem onSelect={() => void reveal()}>
                  <FolderSearch size={14} className="shrink-0" />
                  <span className="flex-1 truncate">在资源管理器中显示</span>
                </ContextMenuItem>
              )}
              {canOpenShell && (
                <ContextMenuItem onSelect={() => void openShell()}>
                  <Terminal size={14} className="shrink-0" />
                  <span className="flex-1 truncate">在终端打开</span>
                </ContextMenuItem>
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        {manageSections.length > 0 && (
          <>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <SlidersHorizontal size={14} className="shrink-0" />
                <span className="flex-1 truncate">整理</span>
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>{manageSections}</ContextMenuSubContent>
            </ContextMenuSub>
          </>
        )}
      </ContextMenuContent>
      {canExport && (
        <ExportMarkdownDialog
          open={exportOpen}
          fileName={node.name}
          onOpenChange={setExportOpen}
          onPick={(format, layout) => {
            setExportOpen(false);
            void exportWorkspaceMarkdown(source, node.path, format, layout);
          }}
        />
      )}
    </>
  );
}
