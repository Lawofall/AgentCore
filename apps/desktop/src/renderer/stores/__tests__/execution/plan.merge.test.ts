import { describe, expect, it } from "vitest";
import { type ExecutionPlan, mergePlanInto } from "../../execution";

function basePlan(summary: string, runId: string): ExecutionPlan {
  return {
    id: "exec-1",
    planType: "multi_agent",
    taskSummary: summary,
    agents: [{ id: "a1", role: "研究员" }],
    runs: [
      {
        id: runId,
        agentId: "a1",
        task: "调研",
        dependsOn: [],
        actId: "act-1",
      },
    ],
    acts: [
      {
        actId: "act-1",
        kind: "multi_agent",
        title: summary,
        anchorRunId: null,
      },
    ],
  };
}

describe("mergePlanInto taskSummary", () => {
  it("keeps host/first-act taskSummary when a later act merges in", () => {
    const host = basePlan("团队调研任务", "run-host");
    const second: ExecutionPlan = {
      id: "exec-1",
      planType: "multi_agent",
      taskSummary: "第二轮：拆解上线路径",
      agents: [{ id: "mod", role: "推进人" }],
      runs: [
        {
          id: "run-mod",
          agentId: "mod",
          task: "推进",
          dependsOn: [],
          actId: "act-2",
        },
      ],
      acts: [
        {
          actId: "act-2",
          kind: "multi_agent",
          title: "第二轮：拆解上线路径",
          anchorRunId: null,
        },
      ],
    };
    const merged = mergePlanInto(host, second);
    expect(merged.taskSummary).toBe("团队调研任务");
    expect(merged.runs.map((r) => r.id).sort()).toEqual([
      "run-host",
      "run-mod",
    ]);
  });

  it("falls back to next summary only when host summary is empty", () => {
    const host = basePlan("", "run-host");
    const next = basePlan("后幕命题", "run-2");
    expect(mergePlanInto(host, next).taskSummary).toBe("后幕命题");
  });
});
