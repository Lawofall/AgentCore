/**
 * 「浏览器」tab 存在性判定（conversationHasBrowserActivity）单测。
 *
 * 单 Agent：一次浏览器活动只可能落在该回合的 `message.process` 里，所以判定就是
 * 「这条会话的过程线里有没有 browser_* 工具」。覆盖：无活动 / 非浏览器工具 /
 * 统一 browser 工具 / 历史 browser_* 名字 / 用完（turn 结束）仍为真 / 只看传进来的消息。
 */

import type { Message } from "@/stores/conversation/types";
import { describe, expect, it } from "vitest";
import {
  conversationHasBrowserActivity,
  isBrowserTool,
} from "../browserActivity";

const MID = "a1";

/** 一条 assistant 消息（带可选过程线）。 */
function assistantMessage(id: string, process?: Message["process"]): Message {
  return {
    id,
    role: "assistant",
    content: "",
    createdAt: "2026-07-26T00:00:00.000Z",
    isStreaming: false,
    ...(process ? { process } : {}),
  };
}

function toolStep(
  toolName: string,
  status: "running" | "success" = "running",
): NonNullable<Message["process"]>[number] {
  return {
    kind: "tool",
    id: "tc-1",
    tool_name: toolName,
    arguments: { url: "https://example.com" },
    result: null,
    status,
  };
}

describe("isBrowserTool", () => {
  it("matches exact browser plus historical browser_* names", () => {
    expect(isBrowserTool("browser")).toBe(true);
    expect(isBrowserTool("browser_navigate")).toBe(true);
    expect(isBrowserTool("browser_screenshot")).toBe(true);
    expect(isBrowserTool("browser_console")).toBe(true);
    expect(isBrowserTool("web_fetch")).toBe(false);
    expect(isBrowserTool("web_search")).toBe(false);
  });
});

describe("conversationHasBrowserActivity", () => {
  it("is false with no messages / no process", () => {
    expect(conversationHasBrowserActivity([])).toBe(false);
    expect(conversationHasBrowserActivity([assistantMessage(MID)])).toBe(false);
  });

  it("is false when the turn used other tools", () => {
    expect(
      conversationHasBrowserActivity([
        assistantMessage(MID, [toolStep("web_search")]),
      ]),
    ).toBe(false);
  });

  it("is true once a browser_* tool ran", () => {
    expect(
      conversationHasBrowserActivity([
        assistantMessage(MID, [toolStep("browser_navigate")]),
      ]),
    ).toBe(true);
  });

  it("is true once the unified browser tool ran", () => {
    expect(
      conversationHasBrowserActivity([
        assistantMessage(MID, [toolStep("browser")]),
      ]),
    ).toBe(true);
  });

  it("stays true after the turn finished (入口窗口 ≠ running 窗口)", () => {
    expect(
      conversationHasBrowserActivity([
        assistantMessage(MID, [toolStep("browser_navigate", "success")]),
      ]),
    ).toBe(true);
  });

  it("only counts the messages it was given", () => {
    const other = assistantMessage("other-turn", [toolStep("browser_navigate")]);
    expect(conversationHasBrowserActivity([other])).toBe(true);
    expect(conversationHasBrowserActivity([assistantMessage(MID)])).toBe(false);
  });
});
