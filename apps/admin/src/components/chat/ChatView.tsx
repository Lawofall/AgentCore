import { InteractionLane } from "@/components/chat/InteractionLane";
import { ProcessLane } from "@/components/chat/ProcessLane";
import { SourceCards } from "@/components/chat/SourceCards";
import {
  type ChatTurnInput,
  resolveChatTurn,
  slottedResolvedAskIds,
} from "@/components/chat/chatTurn";
import { CollapsibleBody } from "@/components/ui/Collapsible";
import { cn } from "@/lib/utils";

/**
 * Admin AI-chat final-state shell. Eats an assistant turn's golden `projected`
 * (the backend oracle) — no client fold, no journal reverse-engineering.
 *
 * Mounted by the hidden `/preview` page; `/replay/:id` was retired with the
 * admin 会话复盘 console.
 */
export function ChatView({
  content,
  projected,
  reasoningContent,
  className,
}: ChatTurnInput & {
  className?: string;
}) {
  const turn = resolveChatTurn({ content, projected, reasoningContent });
  const hasReasoningStep = turn.process.some((s) => s.kind === "reasoning");
  const fallbackReasoning =
    !hasReasoningStep && turn.reasoning.trim() ? turn.reasoning : "";
  const body = turn.content.trim();
  const processHasContent = turn.process.some((s) => s.kind === "content");
  const bodyBlock = body ? (
    <CollapsibleBody content={turn.content} />
  ) : null;
  const leftoverInteractions = turn.interactions.filter(
    (item) => !slottedResolvedAskIds(turn.process, turn.interactions).has(item.id),
  );

  return (
    <div
      aria-label="对话终态"
      className={cn("flex flex-col gap-4", className)}
    >
      {turn.turnWarning && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground">
          {turn.turnWarning}
        </p>
      )}

      {turn.error && (
        <p className="rounded-lg bg-destructive-tint px-3 py-2 text-destructive text-sm">
          {turn.error.message || turn.error.code}
        </p>
      )}

      <article className="min-w-0 w-full space-y-3">
        <ProcessLane
          steps={turn.process}
          fallbackReasoning={fallbackReasoning}
          hideContentSteps={Boolean(body)}
          interactions={turn.interactions}
          fallbackContent={bodyBlock}
        />
        {!body &&
        !processHasContent &&
        turn.process.length === 0 &&
        leftoverInteractions.length === 0 ? (
          <p className="text-muted-foreground text-sm italic">（无正文）</p>
        ) : null}
        <SourceCards citations={turn.citations} />
        <InteractionLane interactions={leftoverInteractions} />
      </article>
    </div>
  );
}
