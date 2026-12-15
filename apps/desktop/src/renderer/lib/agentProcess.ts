// Agent 消息 → 旧版过程时间线（`ProcessStep[]`）的适配层。
//
// 现行 wire 把一轮压成 `reasoning` 字符串 + `tool_steps[]` + `content`，而过程行的
// 全部渲染规则（图标 / 定位芯片 / 折叠摘要 / 成组 / 富结果）吃的是 `ProcessStep`。
// 这里只做形状与命名的换算，不推导任何展示语义：
// - 工具名换成过程行的**旧词根**（read_file → read 等），让 `TOOL_META` /
//   `PEEK_SUPPRESSED` / 富结果渲染这套既有规则直接生效，不必两边各维护一张表。
// - 状态：running → running，ok === false → error，其余 success。
// - `display` 原样透传（工具有就给，没有就是纯文本展开）。

import type { AgentMessage, AgentToolStep } from "@/services/agents";
import type { ProcessStep } from "@/types/events";

export type ToolProcessStep = Extract<ProcessStep, { kind: "tool" }>;

/** 新工具名 → 过程行词根。改这里等于改「这一行叫什么、按哪套规则折叠」。 */
const LEGACY_TOOL_NAME: Record<string, string> = {
  read_file: "read",
  write_file: "write",
  edit_file: "edit",
  list_dir: "file_list",
  grep_search: "grep",
  run_command: "run",
};

export function toolWireName(name: string): string {
  return LEGACY_TOOL_NAME[name] ?? name;
}

function toolStatus(step: AgentToolStep): ToolProcessStep["status"] {
  if (step.running) return "running";
  return step.ok === false ? "error" : "success";
}

export function toolProcessStep(step: AgentToolStep): ToolProcessStep {
  return {
    kind: "tool",
    id: step.id,
    tool_name: toolWireName(step.name),
    arguments: step.args ?? {},
    result: step.result ?? null,
    status: toolStatus(step),
    display: step.display ?? null,
  };
}

/**
 * 一轮的过程步骤。reasoning 与工具调用按时间先后排：思考通常发生在工具之前，工具
 * 之间保持原序；正文（content）不进来——它是答案，由时间线的 fallbackContent 渲染，
 * 永远不进折。
 */
export function messageProcess(
  message: Pick<AgentMessage, "reasoning" | "tool_steps">,
): ProcessStep[] {
  const steps: ProcessStep[] = [];
  if (message.reasoning?.trim()) {
    steps.push({ kind: "reasoning", text: message.reasoning });
  }
  for (const tool of message.tool_steps) {
    steps.push(toolProcessStep(tool));
  }
  return steps;
}
