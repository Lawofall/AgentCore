import { countUnaskedSinceGrant, turnGrantScope } from "@/lib/turnGrantSkips";
import { describe, expect, it } from "vitest";

function call(toolCallId: string, toolName: string) {
  return { toolCallId, toolName };
}

describe("turnGrantScope", () => {
  it("approve_always 只覆盖卡上那个工具", () => {
    const scope = turnGrantScope("approve_always", "terminal");
    expect(scope?.has("terminal")).toBe(true);
    expect(scope?.has("write")).toBe(false);
  });

  it("approve_always_files 覆盖整个文件改动类（含 git 写入）", () => {
    const scope = turnGrantScope("approve_always_files", "write");
    expect(scope?.has("write")).toBe(true);
    expect(scope?.has("edit")).toBe(true);
    expect(scope?.has("git")).toBe(true);
    expect(scope?.has("code_execute")).toBe(false);
  });

  it("普通批准 / 拒绝不是轮内授权", () => {
    expect(turnGrantScope("approve", "terminal")).toBeNull();
    expect(turnGrantScope("deny", "terminal")).toBeNull();
  });
});

describe("countUnaskedSinceGrant", () => {
  const scope = new Set(["terminal"]);

  it("数出授权之后没再弹卡的同类调用", () => {
    const n = countUnaskedSinceGrant({
      calls: [
        call("t1", "terminal"),
        call("t2", "terminal"),
        call("t3", "terminal"),
        call("t4", "terminal"),
      ],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t1"]),
    });
    expect(n).toBe(3);
  });

  it("授权之前的调用不算——那些当时是逐个问过的", () => {
    const n = countUnaskedSinceGrant({
      calls: [
        call("t0", "terminal"),
        call("t1", "terminal"),
        call("t2", "terminal"),
      ],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t0", "t1"]),
    });
    expect(n).toBe(1);
  });

  it("弹过卡的（含被顺带放行的兄弟卡）不算跳过", () => {
    const n = countUnaskedSinceGrant({
      calls: [
        call("t1", "terminal"),
        call("t2", "terminal"),
        call("t3", "terminal"),
      ],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t1", "t2"]),
    });
    expect(n).toBe(1);
  });

  it("覆盖面外的工具不算", () => {
    const n = countUnaskedSinceGrant({
      calls: [call("t1", "terminal"), call("c1", "code_execute")],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t1"]),
    });
    expect(n).toBe(0);
  });

  it("重复到达的同一次调用只数一遍", () => {
    const n = countUnaskedSinceGrant({
      calls: [
        call("t1", "terminal"),
        call("t2", "terminal"),
        call("t2", "terminal"),
      ],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t1"]),
    });
    expect(n).toBe(1);
  });

  it("找不到授权那次调用就不猜：返回 0", () => {
    const n = countUnaskedSinceGrant({
      calls: [call("t2", "terminal"), call("t3", "terminal")],
      grantToolCallId: "t1",
      scope,
      askedToolCallIds: new Set(["t1"]),
    });
    expect(n).toBe(0);
  });
});
