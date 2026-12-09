// @vitest-environment jsdom
import { SidePanelFloatHost } from "@/components/layout/SidePanelFloatHost";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useConversationStore } from "@/stores/conversation";
import {
  WORKSPACE_TAB_ID,
  fileTabId,
  useSidePanelStore,
} from "@/stores/sidePanel";
import type { FloatWindowApi } from "@shared/float-window-contract";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/layout/SidePanelSurfaceBody", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/layout/SidePanelSurfaceBody")
  >("@/components/layout/SidePanelSurfaceBody");
  return {
    ...actual,
    SidePanelSurfaceBody: ({ tabId }: { tabId: string }) => (
      <div data-testid={`float-body-${tabId}`} />
    ),
  };
});

afterEach(() => {
  cleanup();
  window.floatWindowApi = undefined;
  window.__WEB__ = undefined;
});

beforeEach(() => {
  // showFile / floatTab 都要有对话作用域（草稿态不揭右坞）。
  useConversationStore.setState({ currentConversationId: "c1" });
  useSidePanelStore.setState({
    open: true,
    width: 400,
    tabs: [],
    activeTabId: WORKSPACE_TAB_ID,
    floats: [],
    focusSurface: { type: "dock" },
    changesOpen: false,
    changesFocusMessageId: null,
    dismissedContexts: new Set(),
    pendingBadge: 0,
  });
});

/** 可浮动夹具：文件 tab（§十 只允许 file / 工作区 / 改动 浮动），并把它移出停靠区。 */
function openFloatableFile(): string {
  useSidePanelStore.getState().showFile("src/a.ts", "研究员");
  const tabId = fileTabId("src/a.ts");
  useSidePanelStore.getState().floatTab(tabId);
  return tabId;
}

describe("SidePanelFloatHost desktop/web branch", () => {
  it("Web / no floatWindowApi keeps in-app FloatingPanelHost", () => {
    const tabId = openFloatableFile();

    render(
      <TooltipProvider>
        <SidePanelFloatHost />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("floating-panel-host")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "研究员" })).toBeTruthy();
  });

  it("desktop with floatWindowApi skips in-app shell and opens OS window", async () => {
    const open = vi.fn(async () => true);
    const api: FloatWindowApi = {
      open,
      dock: vi.fn(async () => undefined),
      destroy: vi.fn(async () => undefined),
      onClosed: vi.fn(() => () => undefined),
    };
    window.floatWindowApi = api;

    const tabId = openFloatableFile();

    render(
      <TooltipProvider>
        <SidePanelFloatHost />
      </TooltipProvider>,
    );

    expect(screen.queryByTestId("floating-panel-host")).toBeNull();
    await vi.waitFor(() => {
      expect(open).toHaveBeenCalledWith(
        expect.objectContaining({
          tabId,
          conversationId: "c1",
          title: "研究员",
        }),
      );
    });
  });
});
