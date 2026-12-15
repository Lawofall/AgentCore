// 过程时间线的**渲染节点**helper（旧版 `lib/processTimeline.ts` 的展示部分，按现行
// 数据面裁出）：连续工具步骤合并成组、稳定 key、折掩码与视觉泳道。
//
// 采集侧（append*/resolveToolStep 那套 fold 引擎）随单消息模型一起退役，这里不再保留。

import { assertNever } from "@/lib/assertNever";
import type { ProcessStep } from "@/types/events";

export type ToolStep = Extract<ProcessStep, { kind: "tool" }>;

export const PROCESS_STEP_KIND: Record<ProcessStep["kind"], true> = {
  reasoning: true,
  content: true,
  tool: true,
  checkpoint: true,
  approval: true,
  user_interjection: true,
};

/**
 * 时间线渲染节点：连续 ≥2 个工具步合成一个 `tool-group`，孤立工具仍是 `tool`；
 * 位置标记（checkpoint / approval / 插话）与文本步 1:1 透传并打断成组，保持原始顺序。
 */
export type TimelineNode =
  | Exclude<ProcessStep, { kind: "tool" }>
  | { kind: "tool"; step: ToolStep }
  | { kind: "tool-group"; tools: ToolStep[] };

/** 稳定 key：带身份的节点用自身 id，文本节点用同类序号。 */
export function timelineNodeKeys(nodes: TimelineNode[]): string[] {
  const ordinals = new Map<string, number>();
  const ordinalKey = (kind: "reasoning" | "content") => {
    const n = (ordinals.get(kind) ?? 0) + 1;
    ordinals.set(kind, n);
    return `${kind}-${n}`;
  };
  return nodes.map((node) => {
    switch (node.kind) {
      case "checkpoint":
        return `cp-${node.checkpoint_id}`;
      case "user_interjection":
        return `inj-${node.interjection_id}`;
      case "approval":
        return `appr-${node.approval_id}`;
      case "tool":
        return `tool-${node.step.id}`;
      case "tool-group":
        // 组只会向后追加相邻工具，首个工具即稳定身份。
        return `tgrp-${node.tools[0]?.id ?? "empty"}`;
      case "reasoning":
      case "content":
        return ordinalKey(node.kind);
      default:
        return assertNever(node);
    }
  });
}

/** 连续工具步 → 渲染节点（纯函数，不改 process 本身）。 */
export function groupToolRuns(process: ProcessStep[]): TimelineNode[] {
  const nodes: TimelineNode[] = [];
  let run: ToolStep[] = [];
  const flush = () => {
    if (run.length === 0) return;
    nodes.push(
      run.length === 1
        ? { kind: "tool", step: run[0] }
        : { kind: "tool-group", tools: run },
    );
    run = [];
  };
  for (const step of process) {
    const kind = (step as { kind: string }).kind;
    if (!(kind in PROCESS_STEP_KIND)) continue;
    if (step.kind === "tool") {
      run.push(step);
    } else {
      flush();
      nodes.push(step as Exclude<ProcessStep, { kind: "tool" }>);
    }
  }
  flush();
  return nodes;
}

const EMPTY_PENDING_GATES: ReadonlySet<string> = new Set();

/** 折后视觉泳道：`chrome`（过程）· `answer`（正文）· `slot`（待拍板 / 插话）。 */
export type ProcessTurnLane = "chrome" | "answer" | "slot";

export function processTurnLane(
  node: TimelineNode,
  folded: boolean,
): ProcessTurnLane {
  switch (node.kind) {
    case "content":
      return "answer";
    case "user_interjection":
      return "slot";
    case "checkpoint":
      return folded ? "chrome" : "slot";
    case "reasoning":
    case "tool":
    case "tool-group":
    case "approval":
      return "chrome";
    default:
      return assertNever(node);
  }
}

/**
 * 完成态过程折：true = 收进「Thought N steps · Used M tools」摘要。
 * 用户可见正文 / 待拍板 / 插话不进折。纯渲染。
 */
export function processFoldMask(
  nodes: readonly TimelineNode[],
  pendingGateIds: ReadonlySet<string> = EMPTY_PENDING_GATES,
): boolean[] {
  return nodes.map((node) => {
    switch (node.kind) {
      case "reasoning":
      case "tool":
      case "tool-group":
      case "approval":
        return true;
      case "checkpoint":
        return !pendingGateIds.has(node.checkpoint_id);
      case "content":
        return false;
      default:
        return false;
    }
  });
}
