import { watchDirsForExpanded } from "@/components/files/fileTreeWatch";
import { describe, expect, it } from "vitest";

describe("watchDirsForExpanded", () => {
  it("展开 .agentcore 时只 watch 根 + AgentCore", () => {
    expect(watchDirsForExpanded(new Set(["AgentCore"]))).toEqual([
      "",
      "AgentCore",
    ]);
  });

  it("未展开约定根时不加 AgentCore", () => {
    expect(watchDirsForExpanded(new Set(["docs"]))).toEqual(["", "docs"]);
  });
});
