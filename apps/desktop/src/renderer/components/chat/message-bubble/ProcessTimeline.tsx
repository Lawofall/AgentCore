/**
 * 单条助手消息的**过程时间线**（旧版 `message-bubble/ProcessTimeline` 的裁剪版）。
 *
 * 与旧版的差别只有「没有的东西不再渲染」：checkpoint（待拍板）、approval、插话、
 * 图片源、组装心跳在当前 wire 上都不存在，因此这里只留 reasoning / 工具 / 正文三种
 * 节点与整轮过程折。折叠规则、摘要文案、持久化键、间距档位均沿用旧版：
 *
 * - 完成态把过程收成一行 caption（`Thought 2 steps · Used 5 tools`），正文留在
 *   caption 下方——过程是字幕，答案才是内容。
 * - 流式中自动展开；收场后回到用户持久化的选择（默认收起）。
 * - 正文（fallbackContent）永不进折。
 */
import { Markdown } from "@/components/chat/Markdown";
import { ToolLine, ToolLineGroup } from "@/components/chat/ToolLine";
import {
  type TimelineNode,
  groupToolRuns,
  timelineNodeKeys,
} from "@/lib/processTimeline";
import { useStreamAwareDisclosure } from "@/stores/disclosure";
import type { ProcessStep } from "@/types/events";
import { useMemo } from "react";
import { ThinkingHeader } from "./Thinking";

/** 过程 caption 文案：`思考 2 步 · 调用 5 个工具`。只有一种时不带另一半。 */
export function processSummary(nodes: readonly TimelineNode[]): string {
  let reasoning = 0;
  let tools = 0;
  for (const node of nodes) {
    if (node.kind === "reasoning") reasoning += 1;
    else if (node.kind === "tool") tools += 1;
    else if (node.kind === "tool-group") tools += node.tools.length;
  }
  const parts: string[] = [];
  if (reasoning > 0) {
    parts.push(`思考 ${reasoning} 步`);
  }
  if (tools > 0) parts.push(`调用 ${tools} 个工具`);
  return parts.join(" · ");
}

/** 思考块：一行 思考中… / 已思考，展开看 muted 正文。 */
function InlineReasoning({
  text,
  isStreaming,
  persistKey,
}: {
  text: string;
  isStreaming: boolean;
  persistKey?: string | null;
}) {
  const [expanded, toggle] = useStreamAwareDisclosure(
    persistKey ?? null,
    isStreaming,
    {
      settledDefault: false,
    },
  );
  return (
    <div className="process-thought min-w-0 max-w-full">
      <ThinkingHeader
        isStreaming={isStreaming}
        expanded={expanded}
        streamingLabel="思考中…"
        doneLabel="已思考"
        onToggle={toggle}
      />
      {expanded && (
        <div className="mt-2 min-w-0 max-w-full text-muted-foreground">
          <Markdown content={text} isStreaming={isStreaming} muted />
        </div>
      )}
    </div>
  );
}

/** 尾部活动位：还在流、但没有任何一行在跑（模型正在写下一句）。 */
function ProcessEndChrome({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="process-chrome min-w-0 max-w-full">
      <ThinkingHeader
        isStreaming
        expanded={false}
        streamingLabel="思考中…"
        doneLabel=""
        onToggle={() => {}}
      />
    </div>
  );
}

export function ProcessTimeline({
  process,
  isStreaming,
  fallbackContent,
  messageId,
  collapseProcessSteps = true,
}: {
  process: ProcessStep[];
  isStreaming: boolean;
  /** 本轮正文（答案）。永远不进折；空串不占位。 */
  fallbackContent?: string;
  /** 回合作用域（= messageId）：给折叠状态做持久化键。 */
  messageId?: string;
  collapseProcessSteps?: boolean;
}) {
  const nodes = useMemo(() => groupToolRuns(process), [process]);
  const keys = useMemo(() => timelineNodeKeys(nodes), [nodes]);
  const summary = useMemo(() => processSummary(nodes), [nodes]);
  const chromeCount = useMemo(
    () =>
      nodes.reduce(
        (count, node) =>
          count +
          (node.kind === "reasoning"
            ? 1
            : node.kind === "tool"
              ? 1
              : node.kind === "tool-group"
                ? 1
                : 0),
        0,
      ),
    [nodes],
  );
  const reasoningCount = nodes.filter((n) => n.kind === "reasoning").length;
  const toolCount = nodes.reduce(
    (count, node) =>
      count +
      (node.kind === "tool"
        ? 1
        : node.kind === "tool-group"
          ? node.tools.length
          : 0),
    0,
  );

  // 单独一个思考块不值得套一层 caption（旧版同款阈值）。
  const collapseGate =
    collapseProcessSteps &&
    chromeCount > 0 &&
    !(reasoningCount === 1 && toolCount === 0);
  const [expanded, toggleExpanded] = useStreamAwareDisclosure(
    messageId ? `${messageId}:process` : null,
    isStreaming,
    { settledDefault: false },
  );
  const showChrome = !collapseGate || expanded;

  const answer = fallbackContent ?? "";
  const hasLiveNode = process.some(
    (step) => step.kind === "tool" && step.status === "running",
  );
  const showThinkingTail = isStreaming && !hasLiveNode;

  if (nodes.length === 0 && !answer.trim() && !isStreaming) return null;

  return (
    <div className="process-turn">
      {collapseGate && summary && (
        <div className="process-summary">
          <ThinkingHeader
            isStreaming={false}
            expanded={expanded}
            streamingLabel="思考中…"
            doneLabel={summary}
            onToggle={toggleExpanded}
          />
        </div>
      )}
      {showChrome && chromeCount > 0 && (
        <div className="process-chrome space-y-2">
          {nodes.map((node, index) => {
            const key = keys[index];
            if (node.kind === "reasoning") {
              return (
                <InlineReasoning
                  key={key}
                  text={node.text}
                  isStreaming={isStreaming && index === nodes.length - 1}
                  persistKey={messageId ? `${messageId}:reason` : null}
                />
              );
            }
            if (node.kind === "tool") {
              return (
                <ToolLine
                  key={key}
                  step={node.step}
                  turnKey={messageId}
                />
              );
            }
            if (node.kind === "tool-group") {
              return (
                <ToolLineGroup
                  key={key}
                  tools={node.tools}
                  isStreaming={isStreaming}
                  turnKey={messageId}
                  groupKey={node.tools[0]?.id}
                />
              );
            }
            return null;
          })}
        </div>
      )}
      {answer.trim() && (
        <div className="process-answer">
          <Markdown content={answer} isStreaming={isStreaming} />
        </div>
      )}
      <ProcessEndChrome show={showThinkingTail} />
    </div>
  );
}
