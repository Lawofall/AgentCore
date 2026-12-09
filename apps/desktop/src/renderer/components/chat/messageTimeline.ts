import type { MemoryUpdate, Message } from "@/stores/conversation";
import type { PermissionChange } from "@/stores/permissionChanges";

export type TimelineItem =
  | { kind: "message"; at: number; key: string; msg: Message }
  | { kind: "memory"; at: number; key: string; update: MemoryUpdate }
  | {
      kind: "preset-change";
      at: number;
      key: string;
      change: PermissionChange;
    }
  | { kind: "compaction"; at: number; key: string };

const KIND_ORDER: Record<TimelineItem["kind"], number> = {
  message: 0,
  memory: 1,
  "preset-change": 2,
  compaction: 3,
};

/**
 * 记忆卡的锚定时刻：后端给的 `anchor_at`（本次固化窗口最后一条消息 = 被总结那一轮的末尾）
 * 优先。live 语义卡也会带锚点，不只是已删的摘记卡；缺省（老数据）回落到落库时刻 `createdAt`。
 *
 * 卡片右上角展示的时间戳也走这里：既然卡片是按这个时刻插进时间线的，展示落库时刻会让卡片
 * 的时间比它下方那条消息还晚，读起来是乱序。
 */
export const memoryAnchorTime = (update: MemoryUpdate): string =>
  update.anchorAt ?? update.createdAt;

/**
 * 把消息与常驻用户规则配额卡 / 权限模式切换行并成一条时间线。
 * leftover 记忆已更新 / 已整理卡不进时间线。
 */
export function mergeTimeline(
  messages: Message[],
  memoryUpdates: MemoryUpdate[] = [],
  presetChanges: PermissionChange[] = [],
  compactedThrough?: string | null,
): TimelineItem[] {
  const quotaUpdates = memoryUpdates.filter((u) => u.kind === "quota");
  const anchoredCount = quotaUpdates.length + presetChanges.length;
  const base: TimelineItem[] = messages.map(
    (msg): TimelineItem => ({
      kind: "message",
      at: Date.parse(msg.createdAt) || 0,
      key: `m:${msg.id}`,
      msg,
    }),
  );
  if (anchoredCount === 0) {
    return insertCompactionDivider(base, compactedThrough);
  }
  base.sort((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  // Anchored cards (memory 记忆卡 + preset-change 权限模式切换系统行),
  // oldest-first, each dropped just before the NEXT user message that starts after it (= the
  // end of the exchange active at its timestamp), or at the very tail when no later turn
  // exists. A user message is the only exchange boundary; assistant replies / tasks belong to
  // that exchange, so a card always lands after them. A preset switch「下一回合
  // 生效」so anchoring before the next user message puts the「权限模式 A → B」line right ahead of
  // the turn it governs.
  const anchored: TimelineItem[] = [
    ...quotaUpdates.map(
      (update): TimelineItem => ({
        kind: "memory",
        at: Date.parse(memoryAnchorTime(update)) || 0,
        key: `mem:${update.id}`,
        update,
      }),
    ),
    ...presetChanges.map(
      (change): TimelineItem => ({
        kind: "preset-change",
        at: Date.parse(change.at) || 0,
        key: `pc:${change.id}`,
        change,
      }),
    ),
  ].sort((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  const result: TimelineItem[] = [];
  let ai = 0;
  for (const item of base) {
    if (item.kind === "message" && item.msg.role === "user") {
      while (ai < anchored.length && anchored[ai].at < item.at) {
        result.push(anchored[ai++]);
      }
    }
    result.push(item);
  }
  while (ai < anchored.length) result.push(anchored[ai++]);

  return insertCompactionDivider(result, compactedThrough);
}

/**
 * Fold boundary sits after the last loaded message whose ``created_at`` is still
 * at/before ``compacted_through`` (last folded row). Loaded window entirely after
 * the watermark → no divider (boundary is in not-yet-loaded older turns).
 */
function insertCompactionDivider(
  items: TimelineItem[],
  compactedThrough?: string | null,
): TimelineItem[] {
  if (!compactedThrough) return items;
  const at = Date.parse(compactedThrough);
  if (!Number.isFinite(at)) return items;

  let insertAfter = -1;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === "message" && item.at <= at) insertAfter = i;
  }
  if (insertAfter < 0) return items;

  const divider: TimelineItem = { kind: "compaction", at, key: "compaction" };
  return [
    ...items.slice(0, insertAfter + 1),
    divider,
    ...items.slice(insertAfter + 1),
  ];
}
