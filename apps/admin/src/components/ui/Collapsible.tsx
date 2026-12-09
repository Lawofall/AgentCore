import { Markdown } from "@/components/Markdown";
import { cn } from "@/lib/utils";
import { useState } from "react";

/** 扫读密度：超长终稿先夹一层（约 640px），不跟桌面对话「终稿全文」。 */
const COLLAPSE_CHARS = 1600;
const COLLAPSE_LINES = 24;

/**
 * Long-form body with a clamp + 展开全文 toggle.
 *
 * Lives in `ui/` (not the replay stack) because `chat/*` needs it for the
 * fixture-driven preview page, which outlived the operator replay console.
 */
export function CollapsibleBody({
  content,
  fadeFrom = "from-background",
}: {
  content: string;
  /** Match the surface behind the clamp (user bubble is muted). */
  fadeFrom?: string;
}) {
  const long =
    content.length > COLLAPSE_CHARS ||
    content.split("\n").length > COLLAPSE_LINES;
  const [expanded, setExpanded] = useState(!long);

  if (!long) {
    return <Markdown content={content} />;
  }

  return (
    <div className="min-w-0 max-w-full">
      <div
        className={cn(
          "relative min-w-0",
          !expanded && "max-h-[40rem] overflow-hidden",
        )}
      >
        <Markdown content={content} />
        {!expanded && (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t to-transparent",
              fadeFrom,
            )}
          />
        )}
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
        className="mt-2 text-primary text-xs font-medium outline-none hover:underline focus-visible:underline"
      >
        {expanded ? "收起" : "展开全文"}
      </button>
    </div>
  );
}
