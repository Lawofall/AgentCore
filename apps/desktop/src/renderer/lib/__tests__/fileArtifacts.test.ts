import {
  type FileArtifact,
  fileArtifactsFromProcess,
  hasChangePreviews,
  splitExportedSources,
} from "@/lib/fileArtifacts";
import type { ProcessStep } from "@/types/events";
import { describe, expect, it } from "vitest";

function toolStep(
  tool_name: string,
  args: Record<string, unknown>,
  status: "success" | "error" = "success",
): ProcessStep {
  return {
    kind: "tool",
    id: `t-${tool_name}`,
    tool_name,
    arguments: args,
    result: null,
    status,
  };
}

describe("fileArtifacts change previews (A1)", () => {
  it("edit carries edit preview", () => {
    const arts = fileArtifactsFromProcess([
      toolStep("edit", {
        file_path: "src/a.ts",
        old_string: "const x = 1",
        new_string: "const x = 2",
      }),
    ]);
    expect(arts).toHaveLength(1);
    expect(arts[0].change).toEqual({
      kind: "edit",
      oldText: "const x = 1",
      newText: "const x = 2",
    });
    expect(hasChangePreviews(arts)).toBe(true);
  });

  it("write carries write preview", () => {
    const write = fileArtifactsFromProcess([
      toolStep("write", { file_path: "a.md", content: "hello" }),
    ]);
    expect(write[0].change).toEqual({
      kind: "write",
      content: "hello",
      mode: "overwrite",
    });
  });

  it("file_delete carries delete preview", () => {
    const arts = fileArtifactsFromProcess([
      toolStep("file_delete", { path: "gone.ts" }),
    ]);
    expect(arts.find((a) => a.path === "gone.ts")?.change).toEqual({
      kind: "delete",
    });
  });

  it("file_batch operations[] emit per-op artifacts", () => {
    const arts = fileArtifactsFromProcess([
      toolStep("file_batch", {
        operations: [
          { op: "move", source: "old.ts", destination: "new.ts" },
          { op: "copy", source: "a.md", destination: "b.md" },
          { op: "delete", path: "gone.ts" },
        ],
      }),
    ]);
    expect(arts.find((a) => a.path === "new.ts")?.change).toEqual({
      kind: "move",
      fromPath: "old.ts",
    });
    expect(arts.find((a) => a.path === "b.md")?.op).toBe("write");
    expect(arts.find((a) => a.path === "gone.ts")?.change).toEqual({
      kind: "delete",
    });
  });

  it("keeps the last op per path", () => {
    expect(
      fileArtifactsFromProcess([
        toolStep("write", { file_path: "a.ts", content: "1" }),
        toolStep("edit", {
          file_path: "a.ts",
          old_string: "1",
          new_string: "2",
        }),
      ]).map((a) => a.op),
    ).toEqual(["edit"]);
  });

  it("hasChangePreviews is false when no change", () => {
    const bare: FileArtifact[] = [{ path: "x.ts", name: "x.ts", op: "write" }];
    expect(hasChangePreviews(bare)).toBe(false);
  });

  it("failed tool steps are skipped", () => {
    const arts = fileArtifactsFromProcess([
      toolStep("write", { file_path: "a.md", content: "x" }, "error"),
    ]);
    expect(arts).toHaveLength(0);
  });

  it("unknown tools skipped", () => {
    const arts = fileArtifactsFromProcess([
      toolStep("web_search", { query: "x" }),
    ]);
    expect(arts).toHaveLength(0);
  });

});

/** 已验收产物（可选带派生源）。 */
function accepted(path: string, derivedFrom?: string): FileArtifact {
  return {
    path,
    name: path,
    acceptance: "accepted" as const,
    ...(derivedFrom ? { derivedFrom } : {}),
  };
}

describe("splitExportedSources（口径同后端 fold_exported_sources）", () => {
  it("导出件主推、源 md 降为中间稿（都还在，只是分区）", () => {
    const { primary, intermediate } = splitExportedSources([
      accepted("起诉状.md"),
      accepted("起诉状.docx", "起诉状.md"),
    ]);
    expect(primary.map((a) => a.path)).toEqual(["起诉状.docx"]);
    expect(intermediate.map((a) => a.path)).toEqual(["起诉状.md"]);
  });

  it("一源多导：docx + pdf 都主推，只降级那一份源", () => {
    const { primary, intermediate } = splitExportedSources([
      accepted("报告.md"),
      accepted("报告.docx", "报告.md"),
      accepted("报告.pdf", "报告.md"),
    ]);
    expect(primary.map((a) => a.path)).toEqual(["报告.docx", "报告.pdf"]);
    expect(intermediate.map((a) => a.path)).toEqual(["报告.md"]);
  });

  it("没自报 derivedFrom 就不折叠——不按扩展名猜派生关系", () => {
    const { primary, intermediate } = splitExportedSources([
      accepted("报告.md"),
      accepted("报告.docx"),
    ]);
    expect(primary.map((a) => a.path)).toEqual(["报告.md", "报告.docx"]);
    expect(intermediate).toEqual([]);
  });

  it("导出件未过验收 → 源 md 是用户唯一能拿的东西，不得折叠", () => {
    const { primary, intermediate } = splitExportedSources([
      accepted("报告.md"),
      {
        path: "报告.docx",
        name: "报告.docx",
        acceptance: "rejected",
        derivedFrom: "报告.md",
      },
    ]);
    expect(primary.map((a) => a.path)).toEqual(["报告.md", "报告.docx"]);
    expect(intermediate).toEqual([]);
  });

  it("源不在清单 / 空清单 → 无可折叠，导出件照常主推", () => {
    expect(
      splitExportedSources([accepted("报告.docx", "报告.md")]).primary.map(
        (a) => a.path,
      ),
    ).toEqual(["报告.docx"]);
    expect(splitExportedSources([])).toEqual({ primary: [], intermediate: [] });
  });

  it("自报成环 / 自指：宁可不折叠，也不能把清单清空", () => {
    const cycle = splitExportedSources([
      accepted("a.docx", "b.docx"),
      accepted("b.docx", "a.docx"),
    ]);
    expect(cycle.primary.map((a) => a.path)).toEqual(["a.docx", "b.docx"]);
    expect(cycle.intermediate).toEqual([]);
    const selfRef = splitExportedSources([accepted("报告.docx", "报告.docx")]);
    expect(selfRef.primary.map((a) => a.path)).toEqual(["报告.docx"]);
    expect(selfRef.intermediate).toEqual([]);
  });

  it("工具源清单（无验收态）原样通过", () => {
    const tools: FileArtifact[] = [
      { path: "a.ts", name: "a.ts", op: "write" },
      { path: "b.ts", name: "b.ts", op: "edit" },
    ];
    expect(splitExportedSources(tools)).toEqual({
      primary: tools,
      intermediate: [],
    });
  });

  it("预览截图 derivedFrom HTML 不把源页面折成中间稿", () => {
    const { primary, intermediate } = splitExportedSources([
      accepted("site/index.html"),
      {
        path: "site/preview-desktop.jpg",
        name: "preview-desktop.jpg",
        acceptance: "accepted",
        kind: "image",
        derivedFrom: "site/index.html",
      },
    ]);
    expect(primary.map((a) => a.path)).toEqual([
      "site/index.html",
      "site/preview-desktop.jpg",
    ]);
    expect(intermediate).toEqual([]);
  });
});
