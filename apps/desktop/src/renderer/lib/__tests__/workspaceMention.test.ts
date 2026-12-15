import { describe, expect, it, vi } from "vitest";
import {
  type MentionEntry,
  applyMention,
  filterMentionEntries,
  loadWorkspaceMentionIndex,
  mentionQueryAt,
} from "../workspaceMention";

const entry = (
  relPath: string,
  mtimeMs: number | null = null,
): MentionEntry => ({
  relPath,
  name: relPath.split("/").pop() ?? relPath,
  mtimeMs,
});

describe("mentionQueryAt", () => {
  it("句尾的 @ 打开空查询", () => {
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
  });

  it("取光标前的查询词", () => {
    const text = "看下 @合同";
    expect(mentionQueryAt(text, text.length)).toEqual({
      start: 3,
      end: 6,
      query: "合同",
    });
  });

  it("中文标点后也算引用边界", () => {
    const text = "（@报价）";
    expect(mentionQueryAt(text, 4)?.query).toBe("报价");
  });

  it("邮箱 / 账号名不触发", () => {
    const text = "发给 foo@bar";
    expect(mentionQueryAt(text, text.length)).toBeNull();
  });

  it("@ 与光标之间有空白就不算", () => {
    const text = "@合同 附件";
    expect(mentionQueryAt(text, text.length)).toBeNull();
  });

  it("超长查询不再弹面板", () => {
    const text = `@${"很长的名字".repeat(20)}`;
    expect(mentionQueryAt(text, text.length)).toBeNull();
  });
});

describe("applyMention", () => {
  it("替换查询词，已有空格不再补，光标落在空格后", () => {
    const text = "总结 @合同 的要点";
    const trigger = mentionQueryAt(text, 6);
    expect(trigger).not.toBeNull();
    const out = applyMention(text, trigger!, entry("legal/合同.pdf"));
    expect(out.text).toBe("总结 @legal/合同.pdf 的要点");
    expect(out.caret).toBe("总结 @legal/合同.pdf".length);
  });

  it("没空格时补一个，避免和后面的字粘在一起", () => {
    const text = "@合同要点";
    const out = applyMention(text, mentionQueryAt(text, 3)!, entry("合同.pdf"));
    expect(out.text).toBe("@合同.pdf 要点");
  });
});

describe("filterMentionEntries", () => {
  const entries = [
    entry("legal/合同-2024.pdf", 3),
    entry("legal/报价单.xlsx", 2),
    entry("readme.md", 1),
    entry("notes/合同复盘.md", 9),
  ];

  it("名字前缀优先于路径包含，同分按路径深浅与最近修改", () => {
    expect(filterMentionEntries(entries, "合同").map((e) => e.relPath)).toEqual(
      ["notes/合同复盘.md", "legal/合同-2024.pdf"],
    );
    expect(
      filterMentionEntries(entries, "legal/").map((e) => e.relPath),
    ).toEqual(["legal/报价单.xlsx", "legal/合同-2024.pdf"]);
  });

  it("空查询按最近修改排序", () => {
    expect(filterMentionEntries(entries, "").map((e) => e.relPath)).toEqual([
      "notes/合同复盘.md",
      "legal/合同-2024.pdf",
      "legal/报价单.xlsx",
      "readme.md",
    ]);
  });

  it("命中数受 limit 约束", () => {
    expect(filterMentionEntries(entries, "e", 2)).toHaveLength(2);
  });
});

describe("loadWorkspaceMentionIndex", () => {
  it("只收文件、跳过黑名单目录，且不超过上限", async () => {
    const list = vi.fn(async (path: string) => {
      if (path === "") {
        return {
          root: "/w",
          rel_path: "",
          entries: [
            {
              name: "a.md",
              rel_path: "a.md",
              abs_path: "/w/a.md",
              is_dir: false,
              size_bytes: 1,
              mtime: 10,
            },
            {
              name: "legal",
              rel_path: "legal",
              abs_path: "/w/legal",
              is_dir: true,
              size_bytes: 0,
              mtime: 5,
            },
            {
              name: "node_modules",
              rel_path: "node_modules",
              abs_path: "/w/node_modules",
              is_dir: true,
              size_bytes: 0,
              mtime: 1,
            },
          ],
        };
      }
      if (path === "legal") {
        return {
          root: "/w",
          rel_path: "legal",
          entries: [
            {
              name: "b.pdf",
              rel_path: "legal/b.pdf",
              abs_path: "/w/legal/b.pdf",
              is_dir: false,
              size_bytes: 1,
              mtime: 8,
            },
            {
              name: "2024",
              rel_path: "legal/2024",
              abs_path: "/w/legal/2024",
              is_dir: true,
              size_bytes: 0,
              mtime: 7,
            },
          ],
        };
      }
      throw new Error("不该读到这里");
    });

    const index = await loadWorkspaceMentionIndex(list);
    expect(index.map((e) => e.relPath)).toEqual(["a.md", "legal/b.pdf"]);
    expect(list).not.toHaveBeenCalledWith("node_modules");
    expect(list).not.toHaveBeenCalledWith("legal/2024");
  });

  it("单个目录失败不影响整份索引", async () => {
    const list = vi.fn(async (path: string) => {
      if (path === "") {
        return {
          root: "/w",
          rel_path: "",
          entries: [
            {
              name: "ok.md",
              rel_path: "ok.md",
              abs_path: "/w/ok.md",
              is_dir: false,
              size_bytes: 1,
              mtime: 1,
            },
            {
              name: "bad",
              rel_path: "bad",
              abs_path: "/w/bad",
              is_dir: true,
              size_bytes: 0,
              mtime: 1,
            },
          ],
        };
      }
      throw new Error("权限不足");
    });
    const index = await loadWorkspaceMentionIndex(list);
    expect(index.map((e) => e.relPath)).toEqual(["ok.md"]);
  });
});
