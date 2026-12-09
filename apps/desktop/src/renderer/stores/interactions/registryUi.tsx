/**
 * UI bindings for {@link INTERACTION_REGISTRY} — card components + cold-resume
 * renderers. Kept separate from the data registry to avoid React cycles in
 * store / fold modules.
 */

import { CheckpointCard } from "@/components/chat/CheckpointCard";
import { ApprovalTrace } from "@/components/chat/HotDecisionTrace";
import type { ReactNode } from "react";
import type { TimelineProcessKind } from "./registry";
import {
  type TimelineCardBags,
  classifyTimelineInteractionCard,
  timelineIntentionalEmpty,
  timelineMissingCard,
} from "./timelineCardSlot";

export type { TimelineCardBags } from "./timelineCardSlot";

type TimelineNodeId = {
  checkpoint_id?: string;
  approval_id?: string;
};

export type TimelineRenderCtx = {
  messageId: string;
  conversationId: string | null;
  interactive: boolean;
};

/**
 * Render the inline decision card / 痕迹 for a timeline process marker.
 *
 * Two empty paths (do not collapse them back to a bare `null`):
 * - {@link timelineIntentionalEmpty}: 设计上不画（pending 热痕迹、挂起即收口）。
 * - {@link timelineMissingCard}: 有标记但袋子/store 里没有实体；dev 占位，prod 仍空白。
 */
export function renderTimelineInteractionCard(
  processKind: TimelineProcessKind,
  node: TimelineNodeId,
  bags: TimelineCardBags,
  ctx?: TimelineRenderCtx,
): ReactNode {
  const slot = classifyTimelineInteractionCard(processKind, node, bags, ctx);
  if (slot.kind === "intentionalEmpty") return timelineIntentionalEmpty();
  if (slot.kind === "missing") return timelineMissingCard(slot);

  switch (processKind) {
    case "checkpoint": {
      const cp = bags.checkpoints.find((c) => c.id === node.checkpoint_id);
      if (!cp) {
        return timelineMissingCard({
          kind: "missing",
          processKind,
          id: node.checkpoint_id,
        });
      }
      return <CheckpointCard key={cp.id} checkpoint={cp} />;
    }
    case "approval": {
      if (!node.approval_id) {
        return timelineMissingCard({
          kind: "missing",
          processKind,
          id: node.approval_id,
        });
      }
      return (
        <ApprovalTrace
          key={node.approval_id}
          approvalId={node.approval_id}
          messageId={ctx?.messageId ?? ""}
        />
      );
    }
  }
}
