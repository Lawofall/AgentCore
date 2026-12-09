// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { FloatWindowPage, floatWindowEmptyCopy } from "@/pages/FloatWindowPage";
import {
  type DetailTab,
  WORKSPACE_TAB_ID,
  useSidePanelStore,
} from "@/stores/sidePanel";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/layout/SidePanelSurfaceBody", () => ({
  SidePanelSurfaceBody: ({ tabId }: { tabId: string }) => (
    <div data-testid={`float-body-${tabId}`} />
  ),
  sidePanelFloatTitle: (tabId: string, tabs: readonly DetailTab[]) => {
    if (tabId === WORKSPACE_TAB_ID) return "工作区";
    return tabs.find((t) => t.id === tabId)?.title ?? "浮窗";
  },
}));

vi.mock("@/components/layout/WindowControls", () => ({
  WindowControls: (props: { showMinimize?: boolean }) => (
    <div
      data-testid="window-controls"
      data-show-minimize={props.showMinimize === false ? "false" : "true"}
    />
  ),
}));

vi.mock("@/lib/theme", () => ({
  useApplyTheme: () => undefined,
}));

afterEach(() => {
  cleanup();
  window.floatWindowApi = undefined;
});

beforeEach(() => {
  useSidePanelStore.setState({
    open: false,
    width: 400,
    tabs: [],
    activeTabId: WORKSPACE_TAB_ID,
    floats: [],
    focusSurface: { type: "dock" },
  });
});

function renderFloat(search: string) {
  const ui: ReactElement = (
    <TooltipProvider>
      <MemoryRouter initialEntries={[`/float${search}`]}>
        <Routes>
          <Route path="/float" element={<FloatWindowPage />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  return render(ui);
}

describe("floatWindowEmptyCopy", () => {
  it("prioritizes missing params, then cid, then BC capability, then waiting", () => {
    expect(
      floatWindowEmptyCopy({
        missingParams: true,
        conversationId: "",
        syncUnavailable: true,
      }).title,
    ).toBe("缺少浮窗参数");
    expect(
      floatWindowEmptyCopy({
        missingParams: false,
        conversationId: "",
        syncUnavailable: true,
      }).detail,
    ).toBe("缺少对话 id（cid）；无法同步投影态。");
    expect(
      floatWindowEmptyCopy({
        missingParams: false,
        conversationId: "c1",
        syncUnavailable: true,
      }),
    ).toEqual({
      title: "无法同步面板数据",
      detail:
        "当前环境不支持跨窗同步（BroadcastChannel 不可用），浮窗无法从主窗获取面板数据。",
    });
    expect(
      floatWindowEmptyCopy({
        missingParams: false,
        conversationId: "c1",
        syncUnavailable: false,
      }).detail,
    ).toBe("正在从主窗同步面板数据…");
  });
});

describe("FloatWindowPage", () => {
  it("renders a thin shell without AppShell chrome and shows waiting when tab data missing", () => {
    renderFloat("?cid=conv-1&tab=content-detail:missing:missing");
    expect(screen.getByTestId("float-window-page")).toBeTruthy();
    expect(screen.getByTestId("float-window-empty")).toBeTruthy();
    expect(screen.getByText("面板数据尚未同步")).toBeTruthy();
    expect(screen.getByText("正在从主窗同步面板数据…")).toBeTruthy();
    expect(screen.queryByTestId("float-body-content-detail:missing:missing")).toBeNull();
  });

  it("shows structural sync failure when BroadcastChannel is unavailable", () => {
    const OriginalBC = globalThis.BroadcastChannel;
    // @ts-expect-error intentional capability probe
    globalThis.BroadcastChannel = undefined;
    try {
      renderFloat("?cid=conv-1&tab=content-detail:missing:missing");
      expect(screen.getByText("无法同步面板数据")).toBeTruthy();
      expect(
        screen.getByText(
          "当前环境不支持跨窗同步（BroadcastChannel 不可用），浮窗无法从主窗获取面板数据。",
        ),
      ).toBeTruthy();
      expect(screen.queryByText("正在从主窗同步面板数据…")).toBeNull();
      expect(screen.queryByText("面板数据尚未同步")).toBeNull();
    } finally {
      globalThis.BroadcastChannel = OriginalBC;
    }
  });

  it("renders SidePanelSurfaceBody when workspace tab needs no store row", () => {
    renderFloat(`?cid=conv-1&tab=${WORKSPACE_TAB_ID}`);
    expect(screen.getByTestId(`float-body-${WORKSPACE_TAB_ID}`)).toBeTruthy();
    expect(screen.queryByTestId("float-window-empty")).toBeNull();
    expect(screen.getByText("工作区")).toBeTruthy();
  });

  it("renders body for a content tab present in the store", () => {
    const tab: DetailTab = {
      id: "content-detail:m1:m1",
      kind: "content",
      title: "最终回答",
      messageId: "m1",
      contentMessageId: "m1",
      endpoint: "answer",
    };
    useSidePanelStore.setState({ tabs: [tab], activeTabId: tab.id });
    renderFloat("?cid=conv-1&tab=content-detail:m1:m1");
    expect(screen.getByTestId("float-body-content-detail:m1:m1")).toBeTruthy();
    expect(screen.getByText("最终回答")).toBeTruthy();
  });

  it("renders WindowControls without minimize (max + close only)", () => {
    const tab: DetailTab = {
      id: "content-detail:m1:m1",
      kind: "content",
      title: "最终回答",
      messageId: "m1",
      contentMessageId: "m1",
      endpoint: "answer",
    };
    useSidePanelStore.setState({ tabs: [tab], activeTabId: tab.id });
    renderFloat("?cid=conv-1&tab=content-detail:m1:m1");

    expect(screen.getByTestId("window-controls")).toBeTruthy();
    expect(
      screen.getByTestId("window-controls").getAttribute("data-show-minimize"),
    ).toBe("false");
    expect(screen.queryByLabelText("钉回主坞")).toBeNull();
    expect(screen.queryByLabelText("关闭浮窗")).toBeNull();
  });

  it("shows missing-params empty state when tab query is absent", () => {
    renderFloat("?cid=conv-1");
    expect(screen.getByText("缺少浮窗参数")).toBeTruthy();
    expect(
      screen.getByText("需要 #/float?cid=…&tab=… 才能打开对应面板。"),
    ).toBeTruthy();
  });

  it("shows missing-cid empty state when cid is absent", () => {
    renderFloat("?tab=content-detail:missing:missing");
    expect(screen.getByText("面板数据尚未同步")).toBeTruthy();
    expect(
      screen.getByText("缺少对话 id（cid）；无法同步投影态。"),
    ).toBeTruthy();
    expect(screen.queryByText("正在从主窗同步面板数据…")).toBeNull();
  });

  it("with BroadcastChannel posts one request and hydrates from one snapshot", () => {
    const posted: unknown[] = [];
    let onmessage: ((ev: MessageEvent<unknown>) => void) | null = null;
    const OriginalBC = globalThis.BroadcastChannel;
    globalThis.BroadcastChannel = class {
      postMessage(data: unknown) {
        posted.push(data);
      }
      close() {}
      set onmessage(handler: ((ev: MessageEvent<unknown>) => void) | null) {
        onmessage = handler;
      }
      get onmessage() {
        return onmessage;
      }
    } as unknown as typeof BroadcastChannel;

    try {
      renderFloat("?cid=conv-1&tab=content-detail:m1:m1");
      expect(posted).toEqual([
        { type: "request", conversationId: "conv-1", tabId: "content-detail:m1:m1" },
      ]);
      expect(screen.getByText("正在从主窗同步面板数据…")).toBeTruthy();

      act(() => {
        onmessage?.(
          new MessageEvent("message", {
            data: {
              type: "snapshot",
              conversationId: "conv-1",
              tabId: "content-detail:m1:m1",
              snapshot: {
                conversationId: "conv-1",
                tabId: "content-detail:m1:m1",
                tabs: [
                  {
                    id: "content-detail:m1:m1",
                    kind: "content",
                    title: "最终回答",
                    messageId: "m1",
                    contentMessageId: "m1",
                    endpoint: "answer",
                  },
                ],
                changesFocusMessageId: null,
                messages: [],
                executions: {},
                interactions: [],
              },
            },
          }),
        );
      });

      expect(screen.getByTestId("float-body-content-detail:m1:m1")).toBeTruthy();
      expect(posted).toHaveLength(1);
    } finally {
      globalThis.BroadcastChannel = OriginalBC;
    }
  });
});
