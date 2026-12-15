import { BrandMarkIcon } from "@/components/brand/BrandMark";
import { Button, IconButton, SearchTrigger } from "@/components/ui";
import { isWebClient } from "@/lib/capabilities";
import { cn } from "@/lib/utils";
import { SIDEBAR_COLLAPSED_WIDTH, useSidebarStore } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import { PanelLeft, PanelLeftClose, X } from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { AgentSidebarList, MasterAgentRow } from "./AgentSidebarList";
import { UserMenu } from "./UserMenu";

export function Sidebar({
  overlay = false,
  onDismiss,
}: {
  overlay?: boolean;
  onDismiss?: () => void;
} = {}) {
  const storeCollapsed = useSidebarStore((s) => s.collapsed);
  const collapsed = overlay ? false : storeCollapsed;
  const width = useSidebarStore((s) => s.width);
  const resizing = useSidebarStore((s) => s.resizing);
  const setWidth = useSidebarStore((s) => s.setWidth);
  const setResizing = useSidebarStore((s) => s.setResizing);
  const resetWidth = useSidebarStore((s) => s.resetWidth);
  const toggleCollapsed = useSidebarStore((s) => s.toggleCollapsed);
  const openSearch = useUIStore((s) => s.openSearch);

  // 浏览器版没有桌面顶栏（AppShell 已隐藏），品牌 / 折叠按钮改由侧栏顶部承载。
  // 搜索假入口两端都在侧栏（桌面顶栏不再放）。桌面 & 离线预览仍用顶栏放品牌/折叠。
  const webClient = isWebClient();

  const onResizeStart = (e: ReactPointerEvent) => {
    if (collapsed || overlay) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    const onMove = (ev: PointerEvent) =>
      setWidth(startWidth + (ev.clientX - startX));
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <aside
      className={cn(
        "relative flex flex-shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
        overlay
          ? "absolute inset-y-0 left-0 z-40 w-[min(20rem,86vw)] shadow-md"
          : resizing
            ? ""
            : "transition-[width] duration-200",
        overlay &&
          "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
      )}
      style={
        overlay
          ? { backgroundImage: "var(--sidebar-gradient)" }
          : {
              width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : width,
              backgroundImage: "var(--sidebar-gradient)",
            }
      }
      role={overlay ? "dialog" : undefined}
      aria-label={overlay ? "侧栏" : undefined}
    >
      {!collapsed && !overlay && (
        <Button
          variant="ghost"
          aria-label="拖拽调整侧栏宽度（双击还原默认）"
          onPointerDown={onResizeStart}
          onDoubleClick={resetWidth}
          className="absolute right-0 top-0 z-10 h-full w-1 min-w-0 cursor-col-resize rounded-none bg-transparent p-0 hover:bg-primary/40"
        />
      )}

      {/* overlay：无窗口顶栏，品牌 + 关闭。web 宽屏：品牌 + 折叠。Electron 宽屏品牌/折叠在 TitleBar。 */}
      {(overlay || webClient) && (
        <div className="px-2 pt-2">
          <div
            className={`flex items-center gap-1 ${collapsed ? "justify-center" : "px-1"}`}
          >
            {!collapsed && (
              <span className="flex flex-1 items-center gap-1.5 text-sidebar-foreground">
                <BrandMarkIcon size={16} title="AgentCore" />
              </span>
            )}
            {overlay ? (
              <IconButton
                tone="sidebar"
                onClick={() => onDismiss?.()}
                aria-label="关闭侧栏"
              >
                <X size={16} />
              </IconButton>
            ) : (
              <IconButton
                tone="sidebar"
                onClick={toggleCollapsed}
                aria-label={collapsed ? "展开侧栏" : "折叠侧栏"}
              >
                {collapsed ? (
                  <PanelLeft size={16} />
                ) : (
                  <PanelLeftClose size={16} />
                )}
              </IconButton>
            )}
          </div>
        </div>
      )}

      <nav className="flex min-h-0 flex-1 flex-col px-2">
        <div className="shrink-0 space-y-0.5 py-2">
          <SearchTrigger
            collapsed={collapsed}
            onClick={() => {
              openSearch();
              onDismiss?.();
            }}
          />
          <MasterAgentRow collapsed={collapsed} onDismiss={onDismiss} />
        </div>
        <div className="mx-2 shrink-0 border-t border-sidebar-border" />
        <AgentSidebarList collapsed={collapsed} onDismiss={onDismiss} />
        <div className="mx-2 shrink-0 border-t border-sidebar-border" />
      </nav>

      <UserMenu collapsed={collapsed} onDismiss={onDismiss} />
    </aside>
  );
}
