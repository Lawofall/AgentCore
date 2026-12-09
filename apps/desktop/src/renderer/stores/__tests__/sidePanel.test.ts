import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/browserSessions", () => ({
  listBrowserSessions: vi.fn().mockResolvedValue({
    sessions: [],
    activeSessionId: null,
  }),
  closeBrowserSession: vi.fn(),
}));

const detachLocalBrowserHost = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/detachLocalBrowserHost", () => ({
  detachLocalBrowserHost: (...args: unknown[]) =>
    detachLocalBrowserHost(...args),
}));

import { listBrowserSessions } from "@/services/browserSessions";
import { useBrowserSessionsStore } from "../browserSessions";
import { useConversationStore } from "../conversation";
import {
  CHANGES_TAB_ID,
  type DetailTab,
  SIDE_PANEL_DEFAULT_WIDTH,
  SIDE_PANEL_MAX_FLOATS,
  SIDE_PANEL_MAX_TABS,
  SIDE_PANEL_MIN_WIDTH,
  TEAM_BROWSER_TAB_ID,
  TEAM_TERMINAL_TAB_ID,
  WORKSPACE_TAB_ID,
  browserDismissKey,
  contentDetailTabId,
  dismissFocusedFloat,
  entryFileTab,
  fileTabId,
  sidePanelFocusTabId,
  sidePanelMaxWidth,
  simpleTurnDetailTabId,
  terminalDismissKey,
  turnTraceTabId,
  useSidePanelStore,
} from "../sidePanel";
import { nextDockActiveAfterFloat } from "../sidePanel/float";

const listMock = vi.mocked(listBrowserSessions);

const panel = () => useSidePanelStore.getState();
const MID = "msg-1";
const tabId = (contentId: string) => contentDetailTabId(MID, contentId);

/** 通用「详情 tab」夹具：一条消息里的一个内容端点。 */
const detailTab = (contentId: string): DetailTab => ({
  kind: "content",
  id: contentDetailTabId(MID, contentId),
  title: contentId,
  messageId: MID,
  contentMessageId: contentId,
  endpoint: "answer",
});

/** 可浮动夹具：文件 tab（§十 只允许 file / 工作区 / 改动 浮动）。 */
const openFloatableFile = (name: string): string => {
  panel().showFile(`src/${name}.ts`, `${name}.ts`);
  return fileTabId(`src/${name}.ts`);
};

beforeEach(() => {
  // The store hydrates from localStorage at import; pin a known baseline so each
  // test starts from a closed, default-width panel sitting on the 工作区 home tab.
  useSidePanelStore.setState({
    open: false,
    width: 400,
    tabs: [],
    activeTabId: WORKSPACE_TAB_ID,
    floats: [],
    focusSurface: { type: "dock" },
    changesOpen: false,
    changesFocusMessageId: null,
    dismissedContexts: new Set(),
    pendingBadge: 0,
    fileTabChrome: {},
  });
  useConversationStore.setState({ currentConversationId: "conv-test" });
  useBrowserSessionsStore.setState({ pages: [], activePageId: null });
  listMock.mockReset();
  listMock.mockResolvedValue({ sessions: [], activeSessionId: null });
  detachLocalBrowserHost.mockClear();
});

describe("showTurnTrace", () => {
  it("opens a dock tab that cannot float", () => {
    panel().showTurnTrace("conv-test", "msg-1");
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(turnTraceTabId("msg-1"));
    const tab = panel().tabs[0];
    expect(tab?.kind).toBe("turn-trace");
    expect(panel().floatTab(turnTraceTabId("msg-1"))).toBe(false);
  });
});

describe("draft cannot reveal side panel", () => {
  beforeEach(() => {
    useConversationStore.setState({ currentConversationId: null });
  });

  it("openPanel / showWorkspace / toggle(open) are no-ops without a conversation", () => {
    panel().openPanel();
    expect(panel().open).toBe(false);
    panel().showWorkspace();
    expect(panel().open).toBe(false);
    panel().togglePanel();
    expect(panel().open).toBe(false);
  });

  it("openTab with default reveal does not open the dock on draft", () => {
    panel().openTab(detailTab("run-1"));
    expect(panel().tabs.map((t) => t.id)).toEqual([tabId("run-1")]);
    expect(panel().open).toBe(false);
  });

  it("togglePanel can still close if the dock was somehow open", () => {
    useSidePanelStore.setState({ open: true });
    panel().togglePanel();
    expect(panel().open).toBe(false);
  });
});

describe("setWidth", () => {
  it("clamps below the minimum", () => {
    panel().setWidth(100);
    expect(panel().width).toBe(SIDE_PANEL_MIN_WIDTH);
  });

  it("clamps above the dynamic (window-relative) maximum", () => {
    panel().setWidth(9999);
    expect(panel().width).toBe(sidePanelMaxWidth());
  });

  it("rounds and keeps an in-range value", () => {
    panel().setWidth(421.6);
    expect(panel().width).toBe(422);
  });
});

describe("reclampWidth（窗口缩小后收敛到新上限）", () => {
  it("collapses an over-wide width down to the current max", () => {
    // 直接注入越界宽度（绕过 setWidth 的 clamp），模拟「窗口缩小后旧宽度已超新上限」。
    useSidePanelStore.setState({ width: sidePanelMaxWidth() + 400 });
    panel().reclampWidth();
    expect(panel().width).toBe(sidePanelMaxWidth());
  });

  it("is a no-op while the current width still fits", () => {
    const before = panel().width;
    panel().reclampWidth();
    expect(panel().width).toBe(before);
  });
});

describe("cycleWidth（双击手柄在三档间循环）", () => {
  it("cycles 默认 → 最大 → 最小 → 默认", () => {
    panel().setWidth(SIDE_PANEL_DEFAULT_WIDTH);
    panel().cycleWidth();
    expect(panel().width).toBe(sidePanelMaxWidth());
    panel().cycleWidth();
    expect(panel().width).toBe(SIDE_PANEL_MIN_WIDTH);
    panel().cycleWidth();
    expect(panel().width).toBe(SIDE_PANEL_DEFAULT_WIDTH);
  });
});

describe("openTab", () => {
  it("opens the panel, appends and activates the 内容 tab", () => {
    panel().openTab(detailTab("run-1"));
    expect(panel().open).toBe(true);
    expect(panel().tabs.map((t) => t.id)).toEqual([tabId("run-1")]);
    expect(panel().activeTabId).toBe(tabId("run-1"));
  });

  it("dedups by id and updates the title in place", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab({ ...detailTab("run-1"), title: "研究员" });
    expect(panel().tabs).toHaveLength(1);
    expect(panel().tabs[0].title).toBe("研究员");
  });

  it("activate:false keeps the current active tab", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"), { activate: false });
    expect(panel().tabs).toHaveLength(2);
    expect(panel().activeTabId).toBe(tabId("run-1"));
  });

  it("caps the strip at the maximum, dropping the oldest", () => {
    for (let i = 0; i < SIDE_PANEL_MAX_TABS + 2; i++) {
      panel().openTab(detailTab(`run-${i}`));
    }
    expect(panel().tabs).toHaveLength(SIDE_PANEL_MAX_TABS);
    // run-0 and run-1 were pushed out; run-2 is now the oldest.
    expect(panel().tabs[0].id).toBe(tabId("run-2"));
  });
});

describe("closeTab", () => {
  it("falls back to the neighbour 内容 tab (next, else previous)", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    panel().openTab(detailTab("run-3"));
    panel().setActiveTab(tabId("run-2"));
    panel().closeTab(tabId("run-2"));
    // Removing the active middle tab lands on its successor (run-3).
    expect(panel().tabs.map((t) => t.id)).toEqual([
      tabId("run-1"),
      tabId("run-3"),
    ]);
    expect(panel().activeTabId).toBe(tabId("run-3"));
  });

  it("falls back to the 工作区 home when the last 内容 tab is closed", () => {
    panel().openTab(detailTab("run-1"));
    panel().closeTab(tabId("run-1"));
    expect(panel().tabs).toHaveLength(0);
    // The home tab is always there, so the panel stays open.
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("falls back to the 工作区 home when the last 内容 tab is closed", () => {
    panel().openTab(detailTab("run-1"));
    panel().closeTab(tabId("run-1"));
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("keeps the active tab when a different tab is closed", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    panel().setActiveTab(tabId("run-2"));
    panel().closeTab(tabId("run-1"));
    expect(panel().tabs.map((t) => t.id)).toEqual([tabId("run-2")]);
    expect(panel().activeTabId).toBe(tabId("run-2"));
  });
});

describe("reorderContentTabs", () => {
  it("reorders matching tabs at their original index slots", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    panel().openTab(detailTab("run-3"));
    panel().reorderContentTabs([
      tabId("run-3"),
      tabId("run-1"),
      tabId("run-2"),
    ]);
    expect(panel().tabs.map((t) => t.id)).toEqual([
      tabId("run-3"),
      tabId("run-1"),
      tabId("run-2"),
    ]);
  });

  it("reorders a contiguous subset while keeping outsiders fixed", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    panel().openTab(detailTab("run-3"));
    panel().openTab(detailTab("run-4"));
    // Only reorder the middle pair: slots of run-2/run-3 become run-3/run-2.
    panel().reorderContentTabs([tabId("run-3"), tabId("run-2")]);
    expect(panel().tabs.map((t) => t.id)).toEqual([
      tabId("run-1"),
      tabId("run-3"),
      tabId("run-2"),
      tabId("run-4"),
    ]);
  });

  it("keeps floating tabs' relative slots when reordering docked ids", () => {
    const floatingId = openFloatableFile("float");
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    panel().openTab(detailTab("run-3"));
    panel().floatTab(floatingId);
    // Reorder docked run-1 / run-3; the floating file tab stays in its index slot.
    panel().reorderContentTabs([tabId("run-3"), tabId("run-1")]);
    expect(panel().tabs.map((t) => t.id)).toEqual([
      floatingId,
      tabId("run-3"),
      tabId("run-2"),
      tabId("run-1"),
    ]);
    expect(panel().isFloating(floatingId)).toBe(true);
  });

  it("is a no-op for unknown / duplicate / length-mismatch ids", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTab(detailTab("run-2"));
    const before = panel().tabs.map((t) => t.id);

    panel().reorderContentTabs([tabId("run-2"), "ghost"]);
    expect(panel().tabs.map((t) => t.id)).toEqual(before);

    panel().reorderContentTabs([tabId("run-1"), tabId("run-1")]);
    expect(panel().tabs.map((t) => t.id)).toEqual(before);

    // orderedIds longer than matching tabs in state
    panel().reorderContentTabs([
      tabId("run-1"),
      tabId("run-2"),
      tabId("run-3"),
    ]);
    expect(panel().tabs.map((t) => t.id)).toEqual(before);
  });
});

describe("togglePanel", () => {
  it("opens, then closes (keeping the active tab)", () => {
    panel().openTab(detailTab("run-1"));
    panel().togglePanel();
    expect(panel().open).toBe(false);
    expect(panel().activeTabId).toBe(tabId("run-1"));
    panel().togglePanel();
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(tabId("run-1"));
  });
});

describe("openPanel", () => {
  it("reveals the panel without changing the active tab", () => {
    // openPanel reveals the dock without yanking the user off a run-detail tab
    // they're reading.
    panel().openTab(detailTab("run-1"));
    panel().togglePanel(); // close it, keeping run-1 active
    expect(panel().open).toBe(false);
    panel().openPanel();
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(tabId("run-1"));
  });
});

describe("showWorkspace", () => {
  it("reveals the panel on the 工作区 home tab", () => {
    panel().showWorkspace();
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("returns to the home tab from an active 内容 tab without dropping it", () => {
    panel().openTab(detailTab("run-1"));
    panel().showWorkspace();
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
    // The 内容 tab is preserved in the strip, just no longer active.
    expect(panel().tabs.map((t) => t.id)).toEqual([tabId("run-1")]);
  });
});

describe("showContentDetail", () => {
  it("pins an endpoint bubble as a content tab, reveals + activates it", () => {
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    const id = contentDetailTabId(MID, "answer-msg");
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(id);
    const tab = panel().tabs[0];
    expect(tab.kind).toBe("content");
    expect(tab.title).toBe("最终回答");
    // The content tab carries the bubble to render + which endpoint it is (drives
    // the tab icon), not a runId.
    if (tab.kind === "content") {
      expect(tab.contentMessageId).toBe("answer-msg");
      expect(tab.endpoint).toBe("answer");
    }
  });

  it("coexists with 内容 tabs and dedups by its own id", () => {
    panel().openTab(detailTab("run-1"));
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    // One generic detail tab + one content tab; the re-open dedups, not appends.
    expect(panel().tabs).toHaveLength(2);
    expect(panel().tabs.map((t) => t.id)).toEqual([
      tabId("run-1"),
      contentDetailTabId(MID, "answer-msg"),
    ]);
  });
});

describe("showSimpleTurnDetail", () => {
  it("pins a simple-turn Q&A tab, reveals + activates it", () => {
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1", "直接回答");
    const id = simpleTurnDetailTabId(MID);
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(id);
    const tab = panel().tabs[0];
    expect(tab.kind).toBe("simple-turn");
    expect(tab.title).toBe("直接回答");
    if (tab.kind === "simple-turn") {
      expect(tab.promptMessageId).toBe("user-1");
      expect(tab.answerMessageId).toBe("asst-1");
    }
  });

  it("defaults the title to 对话 and dedups by turn id", () => {
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1");
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1", "更新标题");
    expect(panel().tabs).toHaveLength(1);
    expect(panel().tabs[0].title).toBe("更新标题");
    expect(panel().tabs[0].id).toBe(simpleTurnDetailTabId(MID));
  });

  it("coexists with 内容 tabs", () => {
    panel().openTerminalTab();
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1");
    expect(panel().tabs.map((t) => t.kind)).toEqual(["terminal", "simple-turn"]);
  });
});

describe("closeContentTabs", () => {
  it("drops content tabs but keeps 内容 tabs, re-activating a survivor", () => {
    panel().openTerminalTab();
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    // The content tab is active; closing content tabs falls back to the 内容 tab.
    panel().closeContentTabs();
    expect(panel().tabs.map((t) => t.kind)).toEqual(["terminal"]);
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });

  it("also drops simple-turn Q&A tabs (same reading-context cleanup)", () => {
    panel().openTerminalTab();
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1");
    panel().closeContentTabs();
    expect(panel().tabs.map((t) => t.kind)).toEqual(["terminal"]);
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });

  it("falls back to the 工作区 home when no detail tab survives", () => {
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    panel().closeContentTabs();
    expect(panel().tabs).toHaveLength(0);
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("is a no-op when there are no content tabs", () => {
    panel().openTerminalTab();
    panel().closeContentTabs();
    expect(panel().tabs.map((t) => t.id)).toEqual([TEAM_TERMINAL_TAB_ID]);
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });
});

describe("closeConversationScopedTabs（切对话卸作用域内容 tab）", () => {
  it("unloads run / file / content / simple-turn; keeps terminal / browser shells", () => {
    panel().openTab(detailTab("run-1"));
    panel().showFile("src/a.ts", "a.ts");
    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    panel().showSimpleTurnDetail(MID, "user-1", "asst-1");
    panel().openTerminalTab();
    panel().showBrowser();
    panel().showChanges(MID);
    useSidePanelStore.setState({ open: true, width: 480 });

    panel().closeConversationScopedTabs();

    expect(
      panel()
        .tabs.map((t) => t.kind)
        .sort(),
    ).toEqual(["browser", "terminal"]);
    expect(
      panel()
        .tabs.map((t) => t.id)
        .sort(),
    ).toEqual([TEAM_BROWSER_TAB_ID, TEAM_TERMINAL_TAB_ID]);
    // Fixed tabs are not in `tabs`; active 改动 must survive.
    expect(panel().activeTabId).toBe(CHANGES_TAB_ID);
    expect(panel().open).toBe(true);
    expect(panel().width).toBe(480);
  });

  it("falls back to a surviving shell when the active scoped tab is dropped", () => {
    panel().openTab(detailTab("run-1"));
    panel().openTerminalTab();
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
    panel().setActiveTab(tabId("run-1"));
    panel().closeConversationScopedTabs();
    expect(panel().tabs.map((t) => t.id)).toEqual([TEAM_TERMINAL_TAB_ID]);
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });

  it("falls back to the 工作区 home when no shell survives", () => {
    panel().openTab(detailTab("run-1"));
    panel().showFile("src/a.ts", "a.ts");
    panel().closeConversationScopedTabs();
    expect(panel().tabs).toHaveLength(0);
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("strips float entries for unloaded tabs without touching clearFloats semantics", () => {
    panel().openTab(detailTab("run-1"));
    panel().showFile("src/a.ts", "a.ts");
    panel().floatTab(tabId("run-1"));
    panel().floatTab(fileTabId("src/a.ts"));
    panel().floatTab(WORKSPACE_TAB_ID);
    panel().openTerminalTab({ activate: false });
    panel().closeConversationScopedTabs();
    // Scoped floats gone; workspace float left for clearFloats.
    expect(panel().tabs.map((t) => t.id)).toEqual([TEAM_TERMINAL_TAB_ID]);
    expect(panel().floats.map((f) => f.tabId)).toEqual([WORKSPACE_TAB_ID]);
    expect(panel().focusSurface).toEqual({
      type: "float",
      tabId: WORKSPACE_TAB_ID,
    });
  });

  it("is a no-op when only shells / nothing scoped is open", () => {
    panel().openTerminalTab();
    panel().showBrowser();
    const before = panel().tabs.map((t) => t.id);
    panel().closeConversationScopedTabs();
    expect(panel().tabs.map((t) => t.id)).toEqual(before);
    expect(panel().activeTabId).toBe(TEAM_BROWSER_TAB_ID);
  });
});

describe("showChanges / showFile / openTerminalTab（方案 B 顶栏 IA）", () => {
  it("showChanges reveals the panel on the 改动 tab and stores focus", () => {
    panel().showChanges(MID);
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(CHANGES_TAB_ID);
    expect(panel().changesOpen).toBe(true);
    expect(panel().changesFocusMessageId).toBe(MID);
  });

  it("clearChangesFocus drops deep-link focus only", () => {
    panel().showChanges(MID);
    panel().clearChangesFocus();
    expect(panel().changesFocusMessageId).toBeNull();
    expect(panel().activeTabId).toBe(CHANGES_TAB_ID);
    expect(panel().changesOpen).toBe(true);
  });

  it("closeChanges unloads the tab and falls back to 工作区", () => {
    panel().showChanges(MID);
    panel().closeChanges();
    expect(panel().changesOpen).toBe(false);
    expect(panel().changesFocusMessageId).toBeNull();
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("closeChanges after write would not re-pin without showChanges", () => {
    panel().showChanges(MID);
    panel().closeChanges();
    expect(panel().changesOpen).toBe(false);
    panel().showChanges();
    panel().closeChanges();
    expect(panel().changesOpen).toBe(false);
  });

  it("showFile opens a File content tab (path reference) instead of workspace swap", () => {
    panel().showFile("src/a.ts", "a.ts");
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(fileTabId("src/a.ts"));
    expect(panel().tabs[0]).toMatchObject({
      kind: "file",
      path: "src/a.ts",
      name: "a.ts",
    });
  });

  it("showFile with workspaceId scopes tab identity to that desk", () => {
    panel().showFile("notes.md", "notes.md", "folder:landed");
    panel().showFile("notes.md", "notes.md", "folder:other");
    panel().showFile("notes.md", "notes.md");
    const fileTabs = panel().tabs.filter((t) => t.kind === "file");
    expect(fileTabs).toHaveLength(3);
    expect(fileTabs.map((t) => t.id)).toEqual([
      fileTabId("notes.md", "folder:landed"),
      fileTabId("notes.md", "folder:other"),
      fileTabId("notes.md"),
    ]);
    expect(fileTabs[0]).toMatchObject({
      kind: "file",
      path: "notes.md",
      workspaceId: "folder:landed",
    });
  });

  it("entry channel File tab identity does not collide with disk path", () => {
    const path = "doc-1";
    panel().showFile(path, "语气.md");
    panel().openTab(
      entryFileTab({ channel: "document", path, name: "语气.md" }),
    );
    const fileTabs = panel().tabs.filter((t) => t.kind === "file");
    expect(fileTabs).toHaveLength(2);
    expect(fileTabs.map((t) => t.id)).toEqual([
      fileTabId(path),
      fileTabId(path, null, "document"),
    ]);
    expect(fileTabs[1]).toMatchObject({
      kind: "file",
      channel: "document",
      path,
    });
    expect(fileTabs[0].id).not.toBe(fileTabs[1].id);
  });

  it("openTab same id replaces File tab title (entry rename)", () => {
    const tab = entryFileTab({
      channel: "document",
      path: "doc-1",
      name: "旧.md",
    });
    panel().openTab(tab);
    panel().openTab({ ...tab, title: "新.md", name: "新.md" });
    const fileTabs = panel().tabs.filter((t) => t.kind === "file");
    expect(fileTabs).toHaveLength(1);
    expect(fileTabs[0]).toMatchObject({
      id: tab.id,
      title: "新.md",
      name: "新.md",
      channel: "document",
    });
  });

  it("openFileTab without path creates an untitled empty file tab", () => {
    panel().openFileTab();
    const tab = panel().tabs[0];
    expect(tab.kind).toBe("file");
    expect(tab.title).toBe("文件");
    if (tab.kind === "file") {
      expect(tab.path).toBe("");
    }
  });

  it("setFileTabChrome survives openTab replace and clears on closeTab", () => {
    panel().showFile("a.txt", "a.txt");
    const id = panel().tabs.find((t) => t.kind === "file")?.id;
    if (!id) throw new Error("expected file tab");
    panel().setFileTabChrome(id, { dirty: true, confirmDiscard: true });
    panel().showFile("a.txt", "a.txt");
    expect(panel().fileTabChrome[id]).toEqual({
      dirty: true,
      confirmDiscard: true,
    });
    panel().closeTab(id);
    expect(panel().fileTabChrome[id]).toBeUndefined();
  });

  it("openTerminalTab dedups to a single terminal hub tab", () => {
    const a = panel().openTerminalTab();
    const b = panel().openTerminalTab();
    expect(a).toBe(TEAM_TERMINAL_TAB_ID);
    expect(b).toBe(TEAM_TERMINAL_TAB_ID);
    expect(panel().tabs.filter((t) => t.kind === "terminal")).toHaveLength(1);
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });

  it("openTerminalTab collapses legacy multi-instance terminal tabs", () => {
    useSidePanelStore.setState({
      tabs: [
        {
          kind: "terminal",
          id: "terminal:t1",
          title: "终端",
          sessionId: "pty-a",
        },
        {
          kind: "terminal",
          id: "terminal:t2",
          title: "终端",
          sessionId: "pty-b",
        },
      ],
      activeTabId: "terminal:t2",
    });
    const id = panel().openTerminalTab({ activate: false, reveal: false });
    expect(id).toBe(TEAM_TERMINAL_TAB_ID);
    expect(panel().tabs.filter((t) => t.kind === "terminal")).toHaveLength(1);
    expect(panel().tabs[0]).toMatchObject({
      id: TEAM_TERMINAL_TAB_ID,
      sessionId: "pty-b",
    });
    expect(panel().activeTabId).toBe(TEAM_TERMINAL_TAB_ID);
  });

  it("bindTerminalSession updates the hub tab reference in place", () => {
    const id = panel().openTerminalTab();
    panel().bindTerminalSession(id, "pty-1", "终端 1");
    const tab = panel().tabs.find((t) => t.id === TEAM_TERMINAL_TAB_ID);
    expect(tab?.kind).toBe("terminal");
    if (tab?.kind === "terminal") {
      expect(tab.sessionId).toBe("pty-1");
      expect(tab.title).toBe("终端 1");
    }
  });

  it("closeTab on terminal hub dismisses auto-surface for this conversation", () => {
    useConversationStore.setState({ currentConversationId: "conv-term" });
    panel().openTerminalTab();
    panel().closeTab(TEAM_TERMINAL_TAB_ID);
    expect(panel().tabs.some((t) => t.kind === "terminal")).toBe(false);
    expect(
      panel().isAutoSurfaceDismissed(terminalDismissKey("conv-term")),
    ).toBe(true);
  });

  it("openTerminalTab clears a prior terminal dismiss", () => {
    useConversationStore.setState({ currentConversationId: "conv-term" });
    panel().dismissAutoSurface(terminalDismissKey("conv-term"));
    panel().openTerminalTab();
    expect(
      panel().isAutoSurfaceDismissed(terminalDismissKey("conv-term")),
    ).toBe(false);
  });

  it("clearTerminalPreferredSession drops matching hub binding", () => {
    const id = panel().openTerminalTab();
    panel().bindTerminalSession(id, "pty-1");
    panel().clearTerminalPreferredSession("pty-1");
    const tab = panel().tabs.find((t) => t.id === TEAM_TERMINAL_TAB_ID);
    expect(tab?.kind).toBe("terminal");
    if (tab?.kind === "terminal") {
      expect(tab.sessionId).toBeNull();
    }
  });
});

describe("showBrowser（浏览器壳 · 可关内容 tab）", () => {
  it("closeTab on browser hub dismisses auto-surface for this conversation", () => {
    useConversationStore.setState({ currentConversationId: "conv-browser" });
    panel().showBrowser();
    panel().closeTab(TEAM_BROWSER_TAB_ID);
    expect(panel().tabs.some((t) => t.kind === "browser")).toBe(false);
    expect(
      panel().isAutoSurfaceDismissed(browserDismissKey("conv-browser")),
    ).toBe(true);
  });

  it("showBrowser clears a prior browser dismiss", () => {
    useConversationStore.setState({ currentConversationId: "conv-browser" });
    panel().dismissAutoSurface(browserDismissKey("conv-browser"));
    panel().showBrowser();
    expect(
      panel().isAutoSurfaceDismissed(browserDismissKey("conv-browser")),
    ).toBe(false);
  });

  it("reveals the panel and opens/activates the browser content tab", () => {
    panel().showBrowser();
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(TEAM_BROWSER_TAB_ID);
    expect(panel().tabs[0]).toMatchObject({
      kind: "browser",
      id: TEAM_BROWSER_TAB_ID,
    });
  });

  it("dedups the browser tab on re-reveal", () => {
    panel().showBrowser();
    panel().showBrowser();
    expect(panel().tabs.filter((t) => t.kind === "browser")).toHaveLength(1);
    expect(panel().activeTabId).toBe(TEAM_BROWSER_TAB_ID);
  });

  it("leaves the browser tab in the background when a 内容 tab is drilled after it", () => {
    panel().showBrowser();
    panel().openTab(detailTab("run-1"));
    expect(panel().activeTabId).toBe(tabId("run-1"));
    expect(panel().tabs.some((t) => t.id === TEAM_BROWSER_TAB_ID)).toBe(true);
  });

  it("clears pendingBadge on reveal (matches other reveal paths)", () => {
    panel().incrementPendingBadge();
    panel().showBrowser();
    expect(panel().pendingBadge).toBe(0);
  });

  it("creates a blank local page when none exist (after hydrate finds no server)", async () => {
    useConversationStore.setState({ currentConversationId: "conv-browser" });
    panel().showBrowser();
    await vi.waitFor(() => {
      expect(
        useBrowserSessionsStore.getState().pagesFor("conv-browser"),
      ).toHaveLength(1);
    });
    expect(
      useBrowserSessionsStore.getState().pagesFor("conv-browser")[0]?.title,
    ).toBe("新标签页");
    expect(listMock).toHaveBeenCalledWith("conv-browser");
  });

  it("activates hydrated server page instead of ensuring a blank", async () => {
    useConversationStore.setState({ currentConversationId: "conv-server" });
    listMock.mockResolvedValue({
      sessions: [
        {
          sessionId: "sess-1",
          conversationId: "conv-server",
          hostKind: "local",
          control: "agent",
          runId: null,
          createdAt: 1,
          lastUsed: 1,
          url: "https://example.com/",
          title: "Example",
        },
      ],
      activeSessionId: "sess-1",
    });
    panel().showBrowser();
    await vi.waitFor(() => {
      expect(useBrowserSessionsStore.getState().activePageId).toBe(
        "browser-server:sess-1",
      );
    });
    const pages = useBrowserSessionsStore.getState().pagesFor("conv-server");
    expect(pages.some((p) => p.serverSessionId === "sess-1")).toBe(true);
    expect(pages.every((p) => p.serverSessionId)).toBe(true); // no blank forced
  });
});

describe("auto-surface dismiss + pending badge", () => {
  it("clearAutoSurfaceDismiss removes a context", () => {
    panel().dismissAutoSurface("collab:msg-1");
    expect(panel().isAutoSurfaceDismissed("collab:msg-1")).toBe(true);
    panel().clearAutoSurfaceDismiss("collab:msg-1");
    expect(panel().isAutoSurfaceDismissed("collab:msg-1")).toBe(false);
  });

  it("incrementPendingBadge accumulates while panel stays closed", () => {
    panel().incrementPendingBadge();
    panel().incrementPendingBadge();
    expect(panel().pendingBadge).toBe(2);
  });

  it("clears pendingBadge when opening via showWorkspace / openPanel", () => {
    panel().incrementPendingBadge();
    panel().showWorkspace();
    expect(panel().pendingBadge).toBe(0);

    panel().incrementPendingBadge();
    panel().openPanel();
    expect(panel().pendingBadge).toBe(0);
  });

  it("clears pendingBadge when togglePanel opens the dock", () => {
    panel().incrementPendingBadge();
    panel().togglePanel();
    expect(panel().open).toBe(true);
    expect(panel().pendingBadge).toBe(0);
  });

  it("keeps pendingBadge when togglePanel closes the dock", () => {
    panel().showWorkspace();
    panel().incrementPendingBadge();
    panel().togglePanel();
    expect(panel().open).toBe(false);
    expect(panel().pendingBadge).toBe(1);
  });
});

describe("Local browser detach on dock / browser tab close", () => {
  it("closeTab(browser) calls hide before state change", () => {
    panel().showBrowser();
    panel().closeTab(TEAM_BROWSER_TAB_ID);
    expect(detachLocalBrowserHost).toHaveBeenCalledTimes(1);
    expect(panel().tabs.some((t) => t.kind === "browser")).toBe(false);
  });

  it("closePanel / togglePanel(关) call hide only when browser is still docked", () => {
    panel().openPanel();
    panel().closePanel();
    expect(detachLocalBrowserHost).not.toHaveBeenCalled();

    panel().showBrowser();
    detachLocalBrowserHost.mockClear();
    panel().closePanel();
    expect(detachLocalBrowserHost).toHaveBeenCalledTimes(1);

    panel().showBrowser();
    detachLocalBrowserHost.mockClear();
    panel().togglePanel(); // close
    expect(detachLocalBrowserHost).toHaveBeenCalledTimes(1);
  });
});

describe("应用内浮窗（§十 · Move / float·dock / 上限 8）", () => {
  it("nextDockActiveAfterFloat prefers 工作区 when it is still docked", () => {
    expect(
      nextDockActiveAfterFloat(
        {
          activeTabId: tabId("run-1"),
          tabs: [],
          floats: [],
          changesOpen: false,
        },
        tabId("run-1"),
      ),
    ).toBe(WORKSPACE_TAB_ID);
  });

  it("floatTab Moves a file tab out of the dock and focuses the float", () => {
    const id = openFloatableFile("a");
    expect(panel().floatTab(id)).toBe(true);
    expect(panel().isFloating(id)).toBe(true);
    expect(panel().floats).toHaveLength(1);
    expect(panel().tabs.map((t) => t.id)).toEqual([id]);
    expect(panel().focusSurface).toEqual({ type: "float", tabId: id });
    expect(sidePanelFocusTabId(panel())).toBe(id);
    // Dock active leaves the floated tab (Move). 工作区仍停靠 → 回工作区，不优先改动。
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("dockTab pins a float back and activates it in the dock", () => {
    const id = openFloatableFile("a");
    panel().floatTab(id);
    panel().closePanel();
    panel().dockTab(id);
    expect(panel().isFloating(id)).toBe(false);
    expect(panel().floats).toHaveLength(0);
    expect(panel().open).toBe(true);
    expect(panel().activeTabId).toBe(id);
    expect(panel().focusSurface).toEqual({ type: "dock" });
  });

  it("rejects float for terminal / browser / content / simple-turn", () => {
    panel().openTerminalTab();
    expect(panel().floatTab(TEAM_TERMINAL_TAB_ID)).toBe(false);

    panel().showBrowser();
    expect(panel().floatTab(TEAM_BROWSER_TAB_ID)).toBe(false);

    panel().showContentDetail(MID, "answer-msg", "最终回答", "answer");
    expect(panel().floatTab(contentDetailTabId(MID, "answer-msg"))).toBe(false);

    panel().showSimpleTurnDetail(MID, "user-1", "asst-1");
    expect(panel().floatTab(simpleTurnDetailTabId(MID))).toBe(false);

    expect(panel().floats).toHaveLength(0);
  });

  it("rejects float for 改动 until showChanges opened it", () => {
    expect(panel().floatTab(CHANGES_TAB_ID)).toBe(false);
    panel().showChanges();
    expect(panel().floatTab(CHANGES_TAB_ID)).toBe(true);
  });

  it("allows float for workspace / file / changes", () => {
    const fileA = openFloatableFile("a");
    const fileB = openFloatableFile("b");
    panel().showChanges();
    expect(panel().floatTab(fileA)).toBe(true);
    expect(panel().floatTab(fileB)).toBe(true);
    expect(panel().floatTab(WORKSPACE_TAB_ID)).toBe(true);
    expect(panel().floatTab(CHANGES_TAB_ID)).toBe(true);
    expect(
      panel()
        .floats.map((f) => f.tabId)
        .sort(),
    ).toEqual([CHANGES_TAB_ID, WORKSPACE_TAB_ID, fileA, fileB].sort());
  });

  it("rejects a 9th float until one is docked or destroyed", () => {
    const ids: string[] = [];
    for (let i = 0; i < SIDE_PANEL_MAX_FLOATS; i++) {
      const id = openFloatableFile(`f${i}`);
      ids.push(id);
      expect(panel().floatTab(id)).toBe(true);
    }
    const extra = openFloatableFile("extra");
    expect(panel().floatTab(extra)).toBe(false);
    expect(panel().floats).toHaveLength(SIDE_PANEL_MAX_FLOATS);

    panel().dockTab(ids[0]);
    expect(panel().floatTab(extra)).toBe(true);
    expect(panel().floats).toHaveLength(SIDE_PANEL_MAX_FLOATS);
  });

  it("closePanel / togglePanel keep floats and do not destroy them", () => {
    const id = openFloatableFile("a");
    panel().floatTab(id);
    panel().floatTab(WORKSPACE_TAB_ID);
    panel().closePanel();
    expect(panel().open).toBe(false);
    expect(
      panel()
        .floats.map((f) => f.tabId)
        .sort(),
    ).toEqual([WORKSPACE_TAB_ID, id].sort());
    expect(panel().tabs.map((t) => t.id)).toEqual([id]);

    panel().openPanel();
    panel().togglePanel(); // close
    expect(panel().floats).toHaveLength(2);
    expect(panel().isFloating(id)).toBe(true);
  });

  it("floating tabs are not evicted by the closable 12-cap", () => {
    const floatId = openFloatableFile("float");
    panel().floatTab(floatId);
    for (let i = 0; i < SIDE_PANEL_MAX_TABS; i++) {
      panel().openTab(detailTab(`run-${i}`));
    }
    expect(panel().tabs).toHaveLength(SIDE_PANEL_MAX_TABS);
    expect(panel().isFloating(floatId)).toBe(true);
    expect(panel().tabs.some((t) => t.id === floatId)).toBe(true);
    // Oldest docked (run-0) was dropped to make room; float survives.
    expect(panel().tabs.some((t) => t.id === tabId("run-0"))).toBe(false);
  });

  it("workspace detach does not destroy; changes float × closes via destroyFloat", () => {
    expect(panel().floatTab(WORKSPACE_TAB_ID)).toBe(true);
    expect(panel().destroyFloat(WORKSPACE_TAB_ID)).toBe(false);
    expect(panel().isFloating(WORKSPACE_TAB_ID)).toBe(true);

    panel().showChanges();
    panel().floatTab(CHANGES_TAB_ID);
    expect(panel().destroyFloat(CHANGES_TAB_ID)).toBe(true);
    expect(panel().isFloating(CHANGES_TAB_ID)).toBe(false);
    expect(panel().changesOpen).toBe(false);

    panel().dockTab(WORKSPACE_TAB_ID);
    expect(panel().isFloating(WORKSPACE_TAB_ID)).toBe(false);
    expect(panel().activeTabId).toBe(WORKSPACE_TAB_ID);
  });

  it("destroyFloat removes a closable float tab entirely", () => {
    const id = openFloatableFile("a");
    panel().floatTab(id);
    expect(panel().destroyFloat(id)).toBe(true);
    expect(panel().floats).toHaveLength(0);
    expect(panel().tabs).toHaveLength(0);
  });

  it("clearFloats wipes floats and floating file tabs (切对话 API)", () => {
    const fileA = openFloatableFile("a");
    const fileB = openFloatableFile("b");
    panel().floatTab(fileA);
    panel().floatTab(fileB);
    panel().floatTab(WORKSPACE_TAB_ID);
    panel().openTab(detailTab("run-docked"));
    panel().clearFloats();
    expect(panel().floats).toHaveLength(0);
    expect(panel().tabs.map((t) => t.id)).toEqual([tabId("run-docked")]);
    expect(panel().focusSurface).toEqual({ type: "dock" });
  });

  it("openTab on a floating tab focuses the float without opening a dock copy", () => {
    const id = openFloatableFile("a");
    panel().floatTab(id);
    panel().closePanel();
    panel().showFile("src/a.ts", "a.ts 改名");
    expect(panel().open).toBe(false);
    expect(panel().tabs).toHaveLength(1);
    expect(panel().tabs[0]?.title).toBe("a.ts 改名");
    expect(panel().focusSurface).toEqual({ type: "float", tabId: id });
  });

  it("focusFloat / focusDock express the highlight focus surface", () => {
    const fileA = openFloatableFile("a");
    const fileB = openFloatableFile("b");
    panel().floatTab(fileA);
    // Dock active stayed on fileB (it was already active when fileA floated).
    expect(panel().activeTabId).toBe(fileB);
    panel().focusDock();
    expect(sidePanelFocusTabId(panel())).toBe(fileB);
    panel().focusFloat(fileA);
    expect(sidePanelFocusTabId(panel())).toBe(fileA);
    expect(panel().floats[0]?.layout.zIndex).toBeGreaterThan(0);
  });

  it("focusFloat is a no-op when that float is already the focus surface", () => {
    const fileA = openFloatableFile("a");
    const fileB = openFloatableFile("b");
    panel().floatTab(fileA);
    panel().floatTab(fileB);
    const before = panel().floats;
    const zBefore = before.map((f) => f.layout.zIndex);
    panel().focusFloat(fileB);
    expect(panel().floats).toBe(before);
    expect(panel().floats.map((f) => f.layout.zIndex)).toEqual(zBefore);
  });

  it("dismissFocusedFloat docks the focused float (Esc / Ctrl+J)", () => {
    const id = openFloatableFile("a");
    panel().floatTab(id);
    expect(dismissFocusedFloat()).toBe(true);
    expect(panel().floats).toHaveLength(0);
    expect(panel().activeTabId).toBe(id);
    expect(dismissFocusedFloat()).toBe(false);
  });
});
