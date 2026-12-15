import { describe, expect, it } from "vitest";
import { agentEntryCopy, agentMdGist } from "../agentEntry";

describe("agentEntryCopy", () => {
  it("master: 一句问候 + 一句说明 + 至多三条示例", () => {
    const copy = agentEntryCopy({ isMaster: true, agentName: "主 Agent" });
    expect(copy.greeting).toBe("有什么事交给我处理？");
    expect(copy.hint).toContain("专属 Agent");
    expect(copy.examples.length).toBeGreaterThan(0);
    expect(copy.examples.length).toBeLessThanOrEqual(3);
  });

  it("子 Agent: 问候带上事务名", () => {
    const copy = agentEntryCopy({
      isMaster: false,
      agentName: "本地向量库调研",
    });
    expect(copy.greeting).toBe("继续推进「本地向量库调研」");
    expect(copy.examples.length).toBeLessThanOrEqual(3);
  });

  it("子 Agent 名字过长时截断，不撑破问候", () => {
    const long = "这是一个非常非常长的事务名字用来测试截断行为是否生效";
    const copy = agentEntryCopy({ isMaster: false, agentName: long });
    const inner = copy.greeting.replace(/^继续推进「|」$/g, "");
    expect(inner.endsWith("…")).toBe(true);
    expect(inner.length).toBe(24);
  });

  it("名字缺失时退回通用问候", () => {
    expect(agentEntryCopy({ isMaster: false, agentName: "  " }).greeting).toBe(
      "继续推进这个事务",
    );
  });
});

describe("agentMdGist", () => {
  it("跳过 frontmatter 与标题，取第一段正文", () => {
    const md = [
      "---",
      "description: 何时查阅这篇",
      "---",
      "",
      "# 本地向量库调研",
      "",
      "**目标**：对比三款本地向量库的读写性能。",
      "",
      "细节写在 memory/bench.md",
    ].join("\n");
    expect(agentMdGist(md)).toBe("目标：对比三款本地向量库的读写性能。");
  });

  it("第一行就是名字时跳到下一行", () => {
    const md = ["# 报税", "今年报税的分期与凭证都记在这里。"].join("\n");
    expect(agentMdGist(md, { exclude: "报税" })).toBe(
      "今年报税的分期与凭证都记在这里。",
    );
  });

  it("空文件 / 只有标题 / 只有分隔线 → null", () => {
    expect(agentMdGist("")).toBeNull();
    expect(agentMdGist("# 标题\n\n## 小标题")).toBeNull();
    expect(agentMdGist("---\n---\n")).toBeNull();
  });

  it("超长首段截断成一行", () => {
    const gist = agentMdGist(`目标：${"很长的说明".repeat(40)}`);
    expect(gist?.endsWith("…")).toBe(true);
    expect((gist ?? "").length).toBeLessThanOrEqual(90);
  });
});
