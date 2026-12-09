import { PREVIEW_FIXTURES } from "@/preview/fixtures";
import { describe, expect, it } from "vitest";

describe("PREVIEW_FIXTURES catalog", () => {
  it("keeps the live representatives and drops specimens / retired scenes", () => {
    const names = PREVIEW_FIXTURES.map((f) => f.name);
    expect(names.length).toBeGreaterThan(0);
    // 多 Agent 场景已从产品移除：旧标本不该再进目录。
    expect(names).not.toContain("multi_agent_multi_lens_research");
    expect(names).not.toContain("multi_agent_debate");
    expect(names.some((n) => n.includes("stage_card"))).toBe(false);
  });
});
