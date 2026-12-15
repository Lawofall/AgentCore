import { BrandMarkIcon } from "@/components/brand/BrandMark";
import { WindowControls } from "@/components/layout/WindowControls";
import { IconButton } from "@/components/ui";
import { isMac, macTitleBarInsetClass } from "@/lib/platform";
import { clientReleaseChannel } from "@/lib/releaseChannel";
import { SIDEBAR_COLLAPSED_WIDTH, useSidebarStore } from "@/stores/sidebar";
import { PanelLeft, PanelLeftClose } from "lucide-react";

// Shared frameless-window title-bar shell: fixed height, full-width drag region
// (macOS adds a left inset for the traffic lights). Left pane matches the sidebar
// chrome; right pane blends directly into the main canvas without a full-width gray bar.
const SETTINGS_SIDEBAR_WIDTH = 220;

export function TitleBar({
  isSettingsRoute = false,
}: {
  isSettingsRoute?: boolean;
} = {}) {
  const collapsed = useSidebarStore((s) => s.collapsed);
  const width = useSidebarStore((s) => s.width);
  const resizing = useSidebarStore((s) => s.resizing);
  const toggleCollapsed = useSidebarStore((s) => s.toggleCollapsed);
  const isBeta = clientReleaseChannel() === "beta";
  const leftWidth = isSettingsRoute
    ? SETTINGS_SIDEBAR_WIDTH
    : collapsed
      ? SIDEBAR_COLLAPSED_WIDTH
      : width;

  return (
    <header className="flex h-10 shrink-0 items-stretch bg-background [-webkit-app-region:drag]">
      {/* Left: brand + sidebar toggle — seamlessly aligned with the active left sidebar */}
      <div
        className={`flex shrink-0 items-center gap-2 border-r border-sidebar-border bg-sidebar px-3 ${
          isMac ? macTitleBarInsetClass : ""
        } ${resizing || isSettingsRoute ? "" : "transition-[width] duration-200"}`}
        style={{ width: leftWidth }}
      >
        {(isSettingsRoute || !collapsed) && (
          <span className="flex flex-1 items-center gap-1.5 text-sidebar-foreground [-webkit-app-region:no-drag]">
            <BrandMarkIcon size={16} title="AgentCore" />
            {isBeta && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                测试
              </span>
            )}
          </span>
        )}
        {!isSettingsRoute && (
          <IconButton
            tone="sidebar"
            onClick={toggleCollapsed}
            className="[-webkit-app-region:no-drag]"
          >
            {collapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
          </IconButton>
        )}
      </div>

      {/* Right: seamless canvas drag region + window controls */}
      <div className="flex min-w-0 flex-1 items-center justify-end">
        <div className="flex items-center [-webkit-app-region:no-drag]">
          <WindowControls />
        </div>
      </div>
    </header>
  );
}

/**
 * Window chrome for the pre-auth screens (登录 / 加载中 / 后端不可用), which render
 * outside AppShell and would otherwise have no title bar at all. On a frameless window
 * that leaves no way to drag or close the window until login succeeds — so this keeps
 * the drag region + min/max/close (macOS uses the native traffic lights in the inset),
 * while dropping the sidebar toggle (search lives in the sidebar after auth).
 */
export function MinimalTitleBar() {
  return (
    <header
      className={`flex h-10 shrink-0 items-center bg-background [-webkit-app-region:drag] ${isMac ? macTitleBarInsetClass : ""}`}
    >
      <div className="flex-1" />
      <div className="flex items-center [-webkit-app-region:no-drag]">
        <WindowControls />
      </div>
    </header>
  );
}
