import { IconButton } from "@/components/ui";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import { Menu } from "lucide-react";

/** 窄屏根页打开与桌面同一棵侧栏（overlay）。 */
export function NarrowMenuButton() {
  const { setConversationDrawerOpen } = useNarrowLayoutState();

  return (
    <IconButton
      size="md"
      aria-label="打开侧栏"
      onClick={() => setConversationDrawerOpen(true)}
    >
      <Menu size={18} />
    </IconButton>
  );
}
