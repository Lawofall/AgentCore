// @vitest-environment jsdom
/**
 * L3「团队浏览器」M0 活动卡的渲染 + fold 单测：
 * - 聚合判定：≥2 连续 browser_* 步聚合成一卡，混入他工具 / 单步不聚合。
 * - 卡渲染：折叠态只留「浏览器 · N 步」标题，展开态出步骤列表（action + 一行副文）。
 * Phase 1 拆除会话级 browser session 后，关键帧缩略图 / 灯箱用例随实现一并下线
 * （帧是按会话工作区取 blob 的，通道已拆）；卡数据仍只来自随 tool_use_end 落 journal 的 display。
 * 块注释隔开 @vitest-environment 指令，让 organizeImports 保持它在文件首行。
 */

import type { ProcessStep } from "@/types/events";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { isBrowserTool } from "@/lib/browserActivity";
import {
  BrowserActivityCard,
  BrowserResult,
  browserExpandExtras,
  browserHasExpandBody,
  browserResultPeek,
  browserResultTail,
  browserSubline,
  isBrowserActivityGroup,
  isBrowserDisplay,
} from "../BrowserActivityCard";
import { ToolLineGroup } from "../ToolLine";

type ToolStep = Extract<ProcessStep, { kind: "tool" }>;

afterEach(cleanup);

function browserStep(
  id: string,
  over: {
    action: string;
    url: string;
    title?: string;
    detail?: string;
    frame?: string;
    status?: ToolStep["status"];
    tool?: string;
    withDisplay?: boolean;
  },
): ToolStep {
  return {
    kind: "tool",
    id,
    tool_name: over.tool ?? `browser_${over.action}`,
    arguments: { url: over.url, action: over.action },
    result: "ok",
    display:
      over.withDisplay === false
        ? null
        : {
            kind: "browser",
            action: over.action,
            url: over.url,
            title: over.title,
            detail: over.detail,
            frame: over.frame,
          },
    status: over.status ?? "success",
  };
}

function otherStep(id: string): ToolStep {
  return {
    kind: "tool",
    id,
    tool_name: "write",
    arguments: { file_path: "a.txt", content: "x" },
    result: "已写入 a.txt",
    display: null,
    status: "success",
  };
}

describe("browser 聚合判定", () => {
  it("recognizes browser_* tool names", () => {
    expect(isBrowserTool("browser")).toBe(true);
    expect(isBrowserTool("browser_navigate")).toBe(true);
    expect(isBrowserTool("browser_screenshot")).toBe(true);
    expect(isBrowserTool("write")).toBe(false);
    expect(isBrowserTool("web_fetch")).toBe(false);
  });

  it("groups ≥2 consecutive all-browser steps, not mixed or single", () => {
    const nav = browserStep("b1", {
      action: "navigate",
      url: "https://ex.com",
    });
    const click = browserStep("b2", { action: "click", url: "https://ex.com" });
    expect(isBrowserActivityGroup([nav, click])).toBe(true);
    // 单步不聚合（走通用 ToolLine）。
    expect(isBrowserActivityGroup([nav])).toBe(false);
    // 混入非 browser 工具不聚合（走默认工具组 chevron）。
    expect(isBrowserActivityGroup([nav, otherStep("f1")])).toBe(false);
  });

  it("groups ≥2 unified browser(action=…) steps", () => {
    const nav = browserStep("b1", {
      action: "navigate",
      url: "https://ex.com",
      tool: "browser",
    });
    const click = browserStep("b2", {
      action: "click",
      url: "https://ex.com",
      tool: "browser",
    });
    expect(isBrowserActivityGroup([nav, click])).toBe(true);
  });

  it("narrows only a well-formed browser display", () => {
    expect(
      isBrowserDisplay({ kind: "browser", action: "click", url: "https://x" }),
    ).toBe(true);
    // web_fetch 形状（无 kind:"browser"）不误判。
    expect(isBrowserDisplay({ url: "https://x", content: "body" })).toBe(false);
    expect(isBrowserDisplay(null)).toBe(false);
    expect(isBrowserDisplay({ kind: "browser", action: "click" })).toBe(false);
  });
});

describe("browserSubline · 展开卡一行副文", () => {
  it("keeps title when it already contains the url", () => {
    expect(
      browserSubline("http://localhost:5174/", "http://localhost:5174/"),
    ).toBe("http://localhost:5174/");
  });

  it("joins distinct page title and url", () => {
    expect(browserSubline("登录", "https://example.com/login")).toBe(
      "登录 · https://example.com/login",
    );
  });

  it("falls back to whichever side is present", () => {
    expect(browserSubline("", "https://example.com")).toBe(
      "https://example.com",
    );
    expect(browserSubline("示例首页", "")).toBe("示例首页");
    expect(browserSubline(undefined, undefined)).toBe("");
  });
});

describe("browserResultPeek · 单步折叠一行", () => {
  it("prefers page title over action detail for every action", () => {
    expect(
      browserResultTail({
        kind: "browser",
        action: "click",
        url: "https://ex.com",
        title: "Example",
        detail: "点击元素 e13",
      }),
    ).toBe("Example");
    expect(
      browserResultTail({
        kind: "browser",
        action: "snapshot",
        url: "https://ex.com",
        title: "示例首页",
        detail: "读取页面结构（v2）",
      }),
    ).toBe("示例首页");
    expect(
      browserResultTail({
        kind: "browser",
        action: "screenshot",
        url: "https://ex.com",
        detail: "截取当前页面",
      }),
    ).toBe("https://ex.com");
  });

  it("navigate prefers page title over 打开-url detail", () => {
    expect(
      browserResultTail({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com",
        title: "示例首页",
        detail: "打开 https://ex.com",
      }),
    ).toBe("示例首页");
  });

  it("peek is verb · identity (title else url), never action restatement", () => {
    expect(
      browserResultPeek({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com",
        title: "示例首页",
        detail: "打开示例首页",
      }),
    ).toBe("Navigate · 示例首页");
    expect(
      browserResultPeek({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com",
        detail: "打开 https://ex.com",
      }),
    ).toBe("Navigate · https://ex.com");
    expect(
      browserResultPeek({
        kind: "browser",
        action: "scroll",
        url: "https://ex.com/list",
      }),
    ).toBe("Scroll · https://ex.com/list");
    expect(
      browserResultPeek({
        kind: "browser",
        action: "snapshot",
        url: "https://ex.com",
        detail: "读取页面结构（v2）",
      }),
    ).toBe("Snapshot · https://ex.com");
  });

  it("expand extras is the url when the title chip is the page title", () => {
    expect(
      browserExpandExtras({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com/",
        title: "示例首页",
        detail: "打开 https://ex.com",
      }),
    ).toBe("https://ex.com/");
    expect(
      browserHasExpandBody({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com/",
        title: "示例首页",
      }),
    ).toBe(true);
  });

  it("expand extras are empty when the title chip is already the url", () => {
    expect(
      browserExpandExtras({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com/",
        detail: "打开 https://ex.com",
      }),
    ).toBe("");
    expect(
      browserHasExpandBody({
        kind: "browser",
        action: "navigate",
        url: "https://ex.com/",
      }),
    ).toBe(false);
  });
});

describe("BrowserActivityCard · 卡渲染", () => {
  const tools = [
    browserStep("b1", {
      action: "navigate",
      url: "https://example.com",
      detail: "打开示例站",
    }),
    browserStep("b2", {
      action: "click",
      url: "https://example.com/login",
      detail: "点击登录按钮",
    }),
  ];

  it("collapses to a count-title header, hiding step detail", () => {
    render(
      <BrowserActivityCard
        tools={tools}
        isStreaming={false}
      />,
    );
    expect(screen.getByText("浏览器 · 2 步")).toBeTruthy();
    // 折叠态不平铺步骤明细。
    expect(screen.queryByText("打开示例站")).toBeNull();
    expect(screen.queryByText("点击登录按钮")).toBeNull();
    expect(screen.queryByText("打开浏览器")).toBeNull();
    expect(screen.queryByText("查看直播")).toBeNull();
  });

  it("does not show live elapsed on the collapsed header while a step is running", () => {
    const live = [
      browserStep("b1", {
        action: "navigate",
        url: "https://example.com",
        detail: "打开示例站",
      }),
      browserStep("b2", {
        action: "screenshot",
        url: "https://example.com",
        withDisplay: false,
        status: "running",
      }),
    ];
    render(
      <BrowserActivityCard
        tools={live}
        isStreaming={false}
      />,
    );
    expect(screen.getByText("浏览器 · 2 步")).toBeTruthy();
    expect(screen.queryByText("6s")).toBeNull();
    expect(screen.queryByText("1m 30s")).toBeNull();
  });

  it("expands into a step list with action + one subline", () => {
    render(
      <BrowserActivityCard
        tools={tools}
        isStreaming={false}
      />,
    );
    fireEvent.click(screen.getByText("浏览器 · 2 步"));
    expect(screen.getByText("Navigate")).toBeTruthy();
    expect(screen.getByText("Click")).toBeTruthy();
    expect(screen.getByText("https://example.com")).toBeTruthy();
    expect(screen.getByText("https://example.com/login")).toBeTruthy();
    expect(screen.queryByText("打开示例站")).toBeNull();
    expect(screen.queryByText("点击登录按钮")).toBeNull();
  });

  it("keeps a running (no-display) step's slot from the call args", () => {
    const live = [
      browserStep("b1", {
        action: "navigate",
        url: "https://example.com",
        detail: "打开示例站",
      }),
      browserStep("b2", {
        action: "screenshot",
        url: "https://example.com",
        withDisplay: false,
        status: "running",
      }),
    ];
    render(
      <BrowserActivityCard
        tools={live}
        isStreaming={false}
      />,
    );
    fireEvent.click(screen.getByText("浏览器 · 2 步"));
    // 无 display 的进行中步仍占一行（verb 由 tool_name 兜底）。
    expect(screen.getByText("Screenshot")).toBeTruthy();
  });

  it("live unified browser step takes verb from args.action, not slice(browser_)", () => {
    const live = [
      browserStep("b1", {
        action: "navigate",
        url: "https://example.com",
        tool: "browser",
        detail: "打开示例站",
      }),
      browserStep("b2", {
        action: "screenshot",
        url: "https://example.com",
        tool: "browser",
        withDisplay: false,
        status: "running",
      }),
    ];
    render(
      <BrowserActivityCard
        tools={live}
        isStreaming={false}
      />,
    );
    fireEvent.click(screen.getByText("浏览器 · 2 步"));
    expect(screen.getByText("Screenshot")).toBeTruthy();
    expect(screen.queryByText("R")).toBeNull();
    expect(screen.queryByText(/^browser$/i)).toBeNull();
  });
});

describe("BrowserActivityCard · 回放重建", () => {
  const rebuilt = [
    browserStep("b1", {
      action: "navigate",
      url: "https://example.com",
      detail: "打开示例站",
      frame: "browser/step-0001.jpg",
    }),
    browserStep("b2", {
      action: "screenshot",
      url: "https://example.com",
      detail: "首页截图",
      frame: "browser/step-0002.jpg",
    }),
  ];

  it("rebuilds the expanded step list from each step's display", async () => {
    render(<BrowserActivityCard tools={rebuilt} isStreaming={false} />);
    fireEvent.click(screen.getByText("浏览器 · 2 步"));
    await waitFor(() => {
      expect(screen.getByText("Navigate")).toBeTruthy();
      expect(screen.getByText("Screenshot")).toBeTruthy();
    });
  });
});

describe("BrowserResult · 单步展开", () => {
  it("shows the destination url when navigate titled the page", () => {
    render(
      <BrowserResult
        display={{
          kind: "browser",
          action: "navigate",
          url: "https://www.baidu.com/",
          title: "百度一下，你就知道",
          detail: "打开 https://www.baidu.com",
        }}
      />,
    );
    expect(screen.getByText("https://www.baidu.com/")).toBeTruthy();
    expect(screen.queryByText("Navigate")).toBeNull();
    expect(screen.queryByText("打开浏览器")).toBeNull();
  });

  it("renders nothing when the title chip already is the url", () => {
    const { container } = render(
      <BrowserResult
        display={{
          kind: "browser",
          action: "navigate",
          url: "https://example.com",
          detail: "打开 https://example.com",
        }}
      />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("ToolLineGroup · browser 分派", () => {
  it("routes ≥2 browser steps to the activity card", () => {
    render(
      <ToolLineGroup
        tools={[
          browserStep("b1", { action: "navigate", url: "https://ex.com" }),
          browserStep("b2", { action: "click", url: "https://ex.com" }),
        ]}
        isStreaming={false}
      />,
    );
    expect(screen.getByText("浏览器 · 2 步")).toBeTruthy();
  });

  it("routes ≥2 unified browser(action=…) steps to the activity card", () => {
    render(
      <ToolLineGroup
        tools={[
          browserStep("b1", {
            action: "navigate",
            url: "https://ex.com",
            tool: "browser",
          }),
          browserStep("b2", {
            action: "click",
            url: "https://ex.com",
            tool: "browser",
          }),
        ]}
        isStreaming={false}
      />,
    );
    expect(screen.getByText("浏览器 · 2 步")).toBeTruthy();
  });

  it("does not fold a mixed browser+other group into the activity card", () => {
    render(
      <ToolLineGroup
        tools={[
          browserStep("b1", { action: "navigate", url: "https://ex.com" }),
          otherStep("f1"),
        ]}
        isStreaming={false}
      />,
    );
    expect(screen.queryByText(/浏览器 · \d+ 步/)).toBeNull();
  });
});
