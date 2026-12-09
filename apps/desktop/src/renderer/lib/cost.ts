/**
 * Pure cost-derivation helper for the turn cost row (§7.3A). Framework-free on
 * purpose: the money math lives here so it is unit-testable without a DOM, and
 * the components only render the result. (Per-Agent money now shows directly on
 * each graph node from `run.cost`, §7.3B — no payroll split needed.)
 *
 * Money is integer nano throughout (1 unit = 1e9). Platform billed is credits;
 * BYOK is the official CNY card shown as ¥. Legacy community-USD estimates
 * still carry `estimated_currency=USD` (≈$). This never re-prices and **never
 * converts**; it only sums already-priced run totals within a unit + currency.
 */

import {
  type CostMoney,
  type SplitCostMoney,
  higherSplitCost,
  splitCostMoney,
  sumSplitCosts,
} from "@/lib/format";

export type CostLeaf = {
  total: number;
  currency?: string | null;
  estimated_total?: number | null;
  estimated_currency?: string | null;
  pricing_source?: string | null;
};

export type DisplayMoney = CostMoney;

const EMPTY_SPLIT: SplitCostMoney = { billed: null, extra: null };

/**
 * The turn cost to display (§7.3A): prefer the authoritative `turnTotal` from
 * `message_end`; when absent (a stopped/crashed turn never gets one) fall back to
 * the sum of the runs that did finish — a lower bound, but it still shows what the
 * team已花. Returns null when there is nothing real to show, so callers render
 * 「—」/ nothing rather than「0.00 积分」(§7.5).
 *
 * Note `turnTotal` of 0 is returned verbatim (it is a known total, not "unknown");
 * the caller still gates display on `> 0`.
 */
export function resolveTurnCost(
  turnTotal: number | null,
  runCosts: number[],
): number | null {
  const runTotal = runCosts.reduce((n, c) => n + c, 0);
  return turnTotal ?? (runTotal > 0 ? runTotal : null);
}

function hasSplitMoney(split: SplitCostMoney): boolean {
  return (
    (split.billed != null && split.billed.nano > 0) ||
    (split.extra != null && split.extra.nano > 0)
  );
}

/**
 * Turn display bill: platform credits and BYOK ¥ stay two columns. Null = nothing
 * to show. `turnCost.total` already includes the BYOK copy (same card, same CNY).
 */
export function resolveTurnDisplayBill(
  turnCost: CostLeaf | null | undefined,
  runCosts: Array<CostLeaf | null | undefined>,
): SplitCostMoney | null {
  if (turnCost) {
    const split = splitCostMoney(turnCost);
    return hasSplitMoney(split) ? split : EMPTY_SPLIT;
  }
  const split = sumSplitCosts(runCosts);
  return hasSplitMoney(split) ? split : null;
}

/** @deprecated Use {@link resolveTurnDisplayBill}; kept for single-column callers. */
export function resolveTurnDisplayMoney(
  turnCost: CostLeaf | null | undefined,
  runCosts: Array<CostLeaf | null | undefined>,
): DisplayMoney | null {
  const split = resolveTurnDisplayBill(turnCost, runCosts);
  if (!split) return null;
  return split.billed ?? split.extra;
}

export type SpendUsage = {
  input: number;
  output: number;
  reasoning: number;
  cache_hit: number;
  cache_miss: number;
};

export type SpendLine = {
  key: string;
  label: string;
  usage: SpendUsage | null;
  billed: DisplayMoney | null;
  extra: DisplayMoney | null;
  provisional: boolean;
};

export type ReplyInvoice = {
  billed: DisplayMoney | null;
  extra: DisplayMoney | null;
  provisional: boolean;
  lines: SpendLine[];
};

function splitOf(cost: CostLeaf | null | undefined): SplitCostMoney {
  return splitCostMoney(cost);
}

/**
 * The reply's bill.
 *
 * 单 Agent：一次回复就是一条账单。平台额度与 BYOK ¥ 仍是两列。
 * 回合没关门（还在吐字）时数字是「至今」，关门后取账本快照与本地累计里更大的
 * 那一份——账本可能多记一行，本地累计可能早于最后一条 message_end。
 */
export function resolveReplyInvoice(input: {
  ledger: CostLeaf | null | undefined;
  soloAccrued: CostLeaf | null | undefined;
  soloUsage?: SpendUsage | null;
  bubbleLive: boolean;
}): ReplyInvoice {
  const solo = splitOf(input.soloAccrued);
  const ledger = splitOf(input.ledger);
  const bill = higherSplitCost(ledger, solo);
  const provisional =
    input.bubbleLive && (hasSplitMoney(solo) || hasSplitMoney(ledger));
  const lines: SpendLine[] =
    input.soloUsage || hasSplitMoney(solo)
      ? [
          {
            key: "turn",
            label: "本轮",
            usage: input.soloUsage ?? null,
            billed: solo.billed,
            extra: solo.extra,
            provisional: input.bubbleLive,
          },
        ]
      : [];
  return {
    billed: bill.billed,
    extra: bill.extra,
    provisional: Boolean(provisional && hasSplitMoney(bill)),
    lines,
  };
}

export function sumSpendUsage(lines: SpendLine[]): SpendUsage | null {
  const acc: SpendUsage = {
    input: 0,
    output: 0,
    reasoning: 0,
    cache_hit: 0,
    cache_miss: 0,
  };
  let any = false;
  for (const line of lines) {
    const usage = line.usage;
    if (!usage || (usage.input <= 0 && usage.output <= 0)) continue;
    any = true;
    acc.input += usage.input;
    acc.output += usage.output;
    acc.reasoning += usage.reasoning;
    acc.cache_hit += usage.cache_hit;
    acc.cache_miss += usage.cache_miss;
  }
  return any ? acc : null;
}
