import { describe, expect, it, vi } from "vitest";
import { splitMarkdownBlocks } from "../streamingMarkdown";

describe("splitMarkdownBlocks 连续空行回归", () => {
  // 不用毫秒阈值：直接约束生产函数扫描空行的工作量，避免 CI 机器快慢造成波动。
  // 列表/引用等续行也必须跳过已扫描空行，不能只优化会产生边界的分支。
  it.each([
    ["普通段落", "tail"],
    ["无序列表", "- item"],
    ["有序列表", "1. item"],
    ["引用", "> quote"],
    ["空格缩进", "  indented"],
    ["Tab 缩进", "\tindented"],
    ["代码围栏", "```ts\nx\n\nz\n```\n\nend"],
  ])("%s 前的空行只扫描一次", (_name, suffix) => {
    const blankLines = 256;
    const content = `head${"\n".repeat(blankLines)}${suffix}`;
    const trim = vi.spyOn(String.prototype, "trim");
    let blocks: string[] = [];
    let trimCalls = 0;
    try {
      blocks = splitMarkdownBlocks(content);
      trimCalls = trim.mock.calls.length;
    } finally {
      trim.mockRestore();
    }
    expect(blocks.join("")).toBe(content);
    expect(trimCalls).toBeLessThanOrEqual(blankLines + 8);
  });

  it("混合空白空行仍归属于前一块", () => {
    const gap = `\n\n${" \n\t\n \t\n".repeat(64)}`;
    expect(splitMarkdownBlocks(`head${gap}tail`)).toEqual([
      `head${gap}`,
      "tail",
    ]);
  });

  it("跳过长空行组后仍处理下一行的开围栏", () => {
    const prefix = `head${"\n".repeat(256)}`;
    const code = "```ts\nx\n\nz\n```\n\n";
    expect(splitMarkdownBlocks(`${prefix}${code}tail`)).toEqual([
      prefix,
      code,
      "tail",
    ]);
  });

  it("长空行组后的续行不切分，其后的普通段落仍可切分", () => {
    const prefix = `head${"\n".repeat(256)}- item\n\n`;
    expect(splitMarkdownBlocks(`${prefix}tail`)).toEqual([prefix, "tail"]);
  });
});
