import {
  SettingRow,
  SettingsAsync,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import { Button, Card, IconButton, PageHeader } from "@/components/ui";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { formatCompact, formatCost, formatDisplayCost } from "@/lib/format";
import { UsageActivity } from "@/pages/more/usage/UsageActivity";
import { useUsageStore } from "@/stores/usage";
import {
  CACHE_BILLED_AS_MISS_LABEL,
  cacheUsageDisplay,
} from "@agentcore/protocol-fold-kit";
import { KeyRound, RefreshCw } from "lucide-react";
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
  const byok = summary?.billing_mode === "byok";

  return (
    <div>
      <PageHeader
        title="用量"
        action={
          summary ? (
            <SimpleTooltip label="刷新">
              <IconButton
                size="md"
                aria-label="刷新"
                onClick={refresh}
                disabled={loading}
              >
                <RefreshCw
                  size={16}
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
          byok={byok}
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
    <Card className="flex items-center justify-between gap-3 border-border bg-muted/40 px-4 py-2.5">
      <p className="text-xs text-muted-foreground">{message}</p>
      <Button variant="neutral" onClick={onRetry}>
        重试
      </Button>
    </Card>
  );
}

type Summary = NonNullable<
  ReturnType<typeof useUsageStore.getState>["summary"]
>;

function Dashboard({
  summary,
  byok,
  banner,
}: {
  summary: Summary;
  byok: boolean;
  banner: ReactNode;
}) {
  const { today, month } = summary;
  const moneyCurrency = month.cost.currency ?? today.cost.currency;

  return (
    <SettingsStack>
      {banner}
      {byok ? (
        <ByokNote />
      ) : (
        <Card>
          <SettingRow
            surface="list"
            label="本月已用"
            value={formatCost(month.cost.total, moneyCurrency)}
          />
          <SettingRow
            surface="list"
            divider
            label="今日已用"
            value={formatCost(today.cost.total, moneyCurrency)}
          />
        </Card>
      )}

      {summary.recent_daily_cost.some((p) => p.cost_total > 0) && (
        <CostTrend
          points={summary.recent_daily_cost}
          currency={moneyCurrency}
        />
      )}

      <UsageDetail summary={summary} byok={byok} />

      <UsageActivity models={summary.month_by_model ?? []} />
    </SettingsStack>
  );
}

function ByokNote() {
  return (
    <Card variant="muted" className="flex items-start gap-2.5 px-4 py-3">
      <KeyRound size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">
          当前为「自带 Key」模式：对话走你配置的模型与端点。下方以 token
          为主；有产品价目的模型按官网价写成人民币。
        </p>
      </div>
    </Card>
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

function UsageDetail({
  summary,
  byok,
}: {
  summary: Summary;
  byok: boolean;
}) {
  const { today, month } = summary;
  const cache = cacheUsageDisplay(today.usage);
  const monthEst = month.estimated_cost?.total ?? 0;

  const rows: { label: string; value: string }[] = [];
  if (cache.billedAsMiss) {
    rows.push({
      label: "今日缓存",
      value: `${CACHE_BILLED_AS_MISS_LABEL} · ${formatCompact(cache.cacheMiss)}`,
    });
  }
  if (byok) {
    rows.push({
      label: "本月 tokens",
      value: `输入 ${formatCompact(month.usage.input)} · 输出 ${formatCompact(month.usage.output)}`,
    });
    if (monthEst > 0) {
      const currency = month.estimated_cost?.currency;
      rows.push({
        label: "本月花费",
        value: formatDisplayCost(
          monthEst,
          (currency || "CNY").toUpperCase() === "USD",
          currency,
          "cash",
        ),
      });
    }
  }

  if (rows.length === 0) return null;

  return (
    <Card>
      {rows.map((row, i) => (
        <SettingRow
          key={row.label}
          surface="list"
          divider={i > 0}
          label={row.label}
          value={row.value}
        />
      ))}
    </Card>
  );
}
