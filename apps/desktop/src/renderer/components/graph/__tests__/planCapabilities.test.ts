import type { Execution } from "@/stores/execution";
import { describe, expect, it } from "vitest";
import {
  PLAN_GRAPH_CAPABILITIES,
  type PlanType,
  actCapabilities,
  executionGraphCapabilities,
  planCapabilities,
  runActCapabilities,
} from "../planCapabilities";

const ALL_TYPES: PlanType[] = ["single_agent", "multi_agent"];

describe("planCapabilities", () => {
  it("covers every PlanType exactly once in the table", () => {
    expect(Object.keys(PLAN_GRAPH_CAPABILITIES).sort()).toEqual(
      [...ALL_TYPES].sort(),
    );
  });

  it("null / undefined falls back to single_agent (no graph caps)", () => {
    expect(planCapabilities(null)).toEqual(
      PLAN_GRAPH_CAPABILITIES.single_agent,
    );
    expect(planCapabilities(undefined)).toEqual(
      PLAN_GRAPH_CAPABILITIES.single_agent,
    );
  });

  it("auditInject only for team turns", () => {
    expect(planCapabilities("multi_agent").auditInject).toBe(true);
    expect(planCapabilities("single_agent").auditInject).toBe(false);
  });

  it("team graph visibility", () => {
    expect(planCapabilities("single_agent").showsTeamGraph).toBe(false);
    expect(planCapabilities("multi_agent").showsTeamGraph).toBe(true);
  });

  it("inline default expanded for team turns", () => {
    expect(planCapabilities("multi_agent").inlineDefaultExpanded).toBe(true);
    expect(planCapabilities("single_agent").inlineDefaultExpanded).toBe(false);
  });

  it("revision badge styles", () => {
    expect(planCapabilities("single_agent").revisionBadgeStyle).toBe("none");
    expect(planCapabilities("multi_agent").revisionBadgeStyle).toBe("hotfix");
  });

  it("runRedirect stays multi_agent-only", () => {
    expect(planCapabilities("multi_agent").runRedirect).toBe(true);
    expect(planCapabilities("single_agent").runRedirect).toBe(false);
  });
});

describe("actCapabilities", () => {
  it("looks up by act kind (幕级取用)", () => {
    expect(actCapabilities("multi_agent")).toEqual(
      PLAN_GRAPH_CAPABILITIES.multi_agent,
    );
  });

  it("null / undefined falls back to single_agent", () => {
    expect(actCapabilities(null)).toEqual(PLAN_GRAPH_CAPABILITIES.single_agent);
    expect(actCapabilities(undefined)).toEqual(
      PLAN_GRAPH_CAPABILITIES.single_agent,
    );
  });

  it("matches planCapabilities for the same kind (单幕兼容快捷)", () => {
    expect(actCapabilities("multi_agent")).toEqual(
      planCapabilities("multi_agent"),
    );
  });
});

describe("runActCapabilities", () => {
  const twoActs = {
    planType: "multi_agent" as const,
    acts: [
      {
        actId: "act-1",
        kind: "multi_agent" as const,
        title: "调研",
        anchorRunId: null,
      },
      {
        actId: "act-2",
        kind: "multi_agent" as const,
        title: "第二轮",
        anchorRunId: "syn",
      },
    ],
    runs: [
      { id: "syn", actId: "act-1" },
      { id: "mod", actId: "act-2" },
    ],
  } as unknown as Execution;

  it("runRedirect follows the run's act capability", () => {
    expect(runActCapabilities(twoActs, "syn").runRedirect).toBe(true);
    expect(runActCapabilities(twoActs, "mod").runRedirect).toBe(true);
  });

  it("executionGraphCapabilities unions act caps", () => {
    const caps = executionGraphCapabilities(twoActs);
    expect(caps.showsTeamGraph).toBe(true);
    expect(caps.auditInject).toBe(true);
    expect(caps.revisionBadgeStyle).toBe("hotfix");
  });
});
