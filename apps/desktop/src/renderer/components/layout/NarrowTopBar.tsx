import { NarrowMenuButton } from "@/components/layout/NarrowMenuButton";
import { IconButton } from "@/components/ui";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import { isNarrowChatRoute } from "@/lib/useNarrowLayout";
import { useAgentStore } from "@/stores/agents";
import { useSidePanelStore } from "@/stores/sidePanel";
import { PanelRight } from "lucide-react";
import { useLocation } from "react-router-dom";

/** 当前路由指向的 Agent 标题：主 Agent 回落到主 Agent 名，子 Agent 按 id 取名。 */
function chatTitle(
  pathname: string,
  masterId: string | null,
  agents: Record<string, { name: string }>,
): string {
  if (pathname === "/") {
    return (masterId && agents[masterId]?.name) || "主 Agent";
  }
  const match = /^\/agents\/([^/]+)$/.exec(pathname);
  if (!match) return "Agent";
  const id = decodeURIComponent(match[1]);
  return agents[id]?.name ?? "加载中…";
}

/**
 * 窄屏顶栏：菜单键 + 当前 Agent 名称 + 右坞开关。
 */
export function NarrowTopBar() {
  const { isNarrow, hideChrome } = useNarrowLayoutState();
  const { pathname } = useLocation();
  const masterId = useAgentStore((s) => s.masterId);
  const agents = useAgentStore((s) => s.agents);
  const openPanel = useSidePanelStore((s) => s.openPanel);
  const panelOpen = useSidePanelStore((s) => s.open);

  if (!isNarrow || hideChrome || !isNarrowChatRoute(pathname)) return null;

  const title = chatTitle(pathname, masterId, agents);

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-card px-2 pt-[env(safe-area-inset-top)]">
      <NarrowMenuButton />
      <h1
        className="min-w-0 flex-1 truncate text-center text-sm font-medium"
        title={title}
      >
        {title}
      </h1>
      {!panelOpen && (
        <IconButton size="md" aria-label="打开面板" onClick={() => openPanel()}>
          <PanelRight size={18} />
        </IconButton>
      )}
    </header>
  );
}
