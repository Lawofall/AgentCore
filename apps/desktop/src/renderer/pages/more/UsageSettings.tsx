import {
  SettingRow,
  SettingsAsync,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import { Button, IconButton, PageHeader } from "@/components/ui";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { formatCompact, formatCost } from "@/lib/format";
import { UsageActivity } from "@/pages/more/usage/UsageActivity";
import { useUsageStore } from "@/stores/usage";
import {
  CACHE_BILLED_AS_MISS_LABEL,
  cacheUsageDisplay,
} from "@agentcore/protocol-fold-kit";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useEffect } from "react";

/**
 * Account usage — 花的钱，不是剩下的额度。
 *
 * 账户级消费上限已退役（成本配额与计费 §〇·八），这一页只剩**观察**：本月/今日
 * 已用、近 30 日趋势、按对话一行的活动表（列头筛模型，汇总跟筛选走同一窗）。
 * 明细留缓存计价口径与 BYOK 月面。数字来自 `GET /usage/summary`。
 */
export function UsageSettings() {
  const summary = useUsageStore((s) => s.summary);
  const loading = useUsageStore((s) => s.loading);
  const error = useUsageStore((s) => s.error);
  const fetchSummary = useUsageStore((s) => s.fetchSummary);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  const refresh = () => void fetchSummary();

  return (
    <div>
      <PageHeader
        title="用量"
        action={
          summary ? (
            <SimpleTooltip label="刷新">
              <IconButton
                size="sm"
                aria-label="刷新"
                onClick={refresh}
                disabled={loading}
              >
                <RefreshCw
                  size={15}
                  className={loading ? "animate-spin" : undefined}
                />
              </IconButton>
            </SimpleTooltip>
          ) : undefined
        }
      />

      {summary ? (
        <Dashboard
          summary={summary}
          banner={
            error ? (
              <RefreshErrorBanner message={error} onRetry={refresh} />
            ) : null
          }
        />
      ) : (
        <SettingsAsync
          className="mt-6"
          variant="card"
          loading={!error}
          error={error}
          onRetry={refresh}
        />
      )}
    </div>
  );
}

function RefreshErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-2.5">
      <p className="text-xs text-muted-foreground">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}

type Summary = NonNullable<
  ReturnType<typeof useUsageStore.getState>["summary"]
>;

function Dashboard({
  summary,
  banner,
}: {
  summary: Summary;
  banner: ReactNode;
}) {
  const { today, month } = summary;
  const moneyCurrency = month.cost.currency ?? today.cost.currency;
  const cache = cacheUsageDisplay(today.usage);

  return (
    <SettingsStack>
      {banner}

      {/* Flat horizontal KPI strip (zero nested cards) */}
      <div className="grid grid-cols-1 divide-y divide-border border-y border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="py-4 sm:pr-4">
          <div className="text-xs text-muted-foreground">本月已用</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
            {formatCost(month.cost.total, moneyCurrency)}
          </div>
        </div>
        <div className="py-4 sm:px-4">
          <div className="text-xs text-muted-foreground">今日已用</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
            {formatCost(today.cost.total, moneyCurrency)}
          </div>
        </div>
        <div className="py-4 sm:pl-4">
          <div className="text-xs text-muted-foreground">本月 tokens</div>
          <div className="mt-1 text-sm font-medium tabular-nums text-foreground">
            输入 {formatCompact(month.usage.input)} · 输出{" "}
            {formatCompact(month.usage.output)}
          </div>
        </div>
      </div>

      {cache.billedAsMiss && (
        <div className="border-b border-border">
          <SettingRow
            label="今日缓存"
            value={`${CACHE_BILLED_AS_MISS_LABEL} · ${formatCompact(cache.cacheMiss)}`}
          />
        </div>
      )}

      {summary.recent_daily_cost.some((p) => p.cost_total > 0) && (
        <CostTrend
          points={summary.recent_daily_cost}
          currency={moneyCurrency}
        />
      )}

      <UsageActivity models={summary.month_by_model ?? []} />
    </SettingsStack>
  );
}

function weekdayLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return `周${["日", "一", "二", "三", "四", "五", "六"][d.getUTCDay()]}`;
}

/** Headroom so the max-day dot isn't clipped at the plot top. */
const TREND_TOP_PAD = 8;

function trendY(cost: number, max: number): number {
  if (max <= 0) return 100;
  return TREND_TOP_PAD + (1 - cost / max) * (100 - TREND_TOP_PAD);
}

function trendCoords(
  points: Summary["recent_daily_cost"],
  max: number,
): { x: number; y: number }[] {
  const n = points.length;
  if (n === 0) return [];
  return points.map((p, i) => ({
    x: ((i + 0.5) / n) * 100,
    y: trendY(p.cost_total, max),
  }));
}

function trendLineD(coords: { x: number; y: number }[]): string {
  return coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
    .join(" ");
}

function trendAreaD(coords: { x: number; y: number }[]): string {
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (!first || !last) return "";
  const ridge = coords
    .map((c) => `L${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
    .join(" ");
  return `M${first.x.toFixed(2)} 100 ${ridge} L${last.x.toFixed(2)} 100 Z`;
}

function CostTrend({
  points,
  currency,
}: {
  points: Summary["recent_daily_cost"];
  currency?: string | null;
}) {
  // 折线 + 锚点画趋势；零日落基线（不画地板柱）。图是装饰，数字在 sr-only 表。
  const max = points.reduce((m, p) => Math.max(m, p.cost_total), 0);
  const total = points.reduce((s, p) => s + p.cost_total, 0);
  const coords = trendCoords(points, max);
  const lineD = trendLineD(coords);
  const areaD = trendAreaD(coords);

  return (
    <SettingsSection
      title="近 30 日成本"
      action={
        <span className="text-xs text-muted-foreground">
          合计 {formatCost(total, currency)}
        </span>
      }
    >
      <table className="sr-only">
        <caption>近 30 日每日成本</caption>
        <thead>
          <tr>
            <th scope="col">日期</th>
            <th scope="col">成本</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.date}>
              <th scope="row">{p.date}</th>
              <td>{formatCost(p.cost_total, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 border-b border-border">
          <svg
            aria-hidden
            className="size-full overflow-visible"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            <title>近 30 日成本趋势</title>
            {areaD ? <path className="fill-primary/15" d={areaD} /> : null}
            {lineD ? (
              <path
                className="fill-none stroke-primary"
                d={lineD}
                data-testid="cost-trend-line"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
        </div>
        <div className="relative flex" aria-hidden>
          {points.map((p, i) => (
            <SimpleTooltip
              key={p.date}
              label={`${weekdayLabel(p.date)} · ${formatCost(p.cost_total, currency)}`}
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="relative h-28 w-full">
                  <div
                    className="absolute left-1/2 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-primary ring-2 ring-background"
                    data-testid="cost-trend-dot"
                    style={{ bottom: `${100 - (coords[i]?.y ?? 100)}%` }}
                  />
                </div>
                <span className="mt-2 text-center text-xs text-muted-foreground">
                  {i === 0 || i === points.length - 1 || i % 7 === 0
                    ? weekdayLabel(p.date)
                    : ""}
                </span>
              </div>
            </SimpleTooltip>
          ))}
        </div>
      </div>
    </SettingsSection>
  );
}
