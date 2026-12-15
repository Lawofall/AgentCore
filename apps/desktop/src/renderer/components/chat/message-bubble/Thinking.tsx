/**
 * 无边框披露头，供 {@link ProcessTimeline} 的思考块与整轮过程摘要共用
 * （对齐 Cursor 的轻量内联思考样式）。
 *
 * `w-auto`（非整行）：收起时不把下方正文旁白视觉上收编成 Thought「正文」。
 */
import { Button } from "@/components/ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { LiveFlow, LiveFlowDots, LiveFlowText } from "./LiveFlow";

export { ThinkingDots } from "./LiveFlow";

export function ThinkingHeader({
  isStreaming,
  expanded,
  streamingLabel,
  doneLabel,
  onToggle,
}: {
  isStreaming: boolean;
  expanded: boolean;
  streamingLabel: string;
  doneLabel: string;
  onToggle: () => void;
}) {
  const header = (
    <Button
      variant="ghost"
      onClick={onToggle}
      className="h-auto w-auto justify-start gap-2 px-0 py-0 text-sm font-normal text-muted-foreground hover:text-foreground"
    >
      {isStreaming ? (
        <>
          <LiveFlowDots active />
          <LiveFlowText>{streamingLabel}</LiveFlowText>
        </>
      ) : (
        <>
          <span>{doneLabel}</span>
          {expanded ? (
            <ChevronDown size={14} className="shrink-0" />
          ) : (
            <ChevronRight size={14} className="shrink-0" />
          )}
        </>
      )}
    </Button>
  );
  if (!isStreaming) return header;
  return (
    <LiveFlow active className="inline-flex w-auto">
      {header}
    </LiveFlow>
  );
}
