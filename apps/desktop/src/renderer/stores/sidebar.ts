import { createZustandUiStorage } from "@/lib/uiStorage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

const uiPersistStorage = createJSONStorage(() => createZustandUiStorage());

/** Expanded sidebar widths (px). Preserve existing widths down to 240. */
export const SIDEBAR_MIN_WIDTH = 240;
export const SIDEBAR_DEFAULT_WIDTH = 260;
export const SIDEBAR_MAX_WIDTH = 400;
/** Collapsed icon rail — fixed, not part of the drag range. */
export const SIDEBAR_COLLAPSED_WIDTH = 56;

export function clampSidebarWidth(w: number): number {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, Math.round(w)),
  );
}

interface SidebarState {
  collapsed: boolean;
  /** Expanded-rail width in px, clamped to [240, 400] (persisted). */
  width: number;
  /** True while the user is dragging the resize handle (session-only; not persisted). */
  resizing: boolean;

  toggleCollapsed: () => void;
  setCollapsed: (collapsed: boolean) => void;
  setWidth: (width: number) => void;
  setResizing: (resizing: boolean) => void;
  /** Double-click resize handle → restore default width. */
  resetWidth: () => void;
}

export const useSidebarStore = create<SidebarState>()(
  persist(
    (set) => ({
      collapsed: false,
      width: SIDEBAR_DEFAULT_WIDTH,
      resizing: false,

      toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
      setCollapsed: (collapsed) => set({ collapsed }),
      setWidth: (width) => set({ width: clampSidebarWidth(width) }),
      setResizing: (resizing) => set({ resizing }),
      resetWidth: () => set({ width: SIDEBAR_DEFAULT_WIDTH }),
    }),
    {
      name: "sidebar",
      storage: uiPersistStorage,
      // Persist only view prefs (rail collapse + width) so layout survives
      // restarts; methods / the ephemeral drag flag aren't serialized.
      partialize: (s) => ({
        collapsed: s.collapsed,
        width: s.width,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        state.width = clampSidebarWidth(
          typeof state.width === "number" && Number.isFinite(state.width)
            ? state.width
            : SIDEBAR_DEFAULT_WIDTH,
        );
      },
    },
  ),
);
