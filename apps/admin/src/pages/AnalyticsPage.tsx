import { CostTrendBars } from "@/components/charts";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, Page, PageHeader, SectionHeader } from "@/components/ui/Page";
import {
  EmptyState,
  ErrorState,
  Refreshing,
  StaleDataNotice,
  TableSkeleton,
} from "@/components/ui/States";
import {
  TableFrame,
  TableMessageRow,
  TableRow,
  THead,
  Td,
  Th,
} from "@/components/ui/Table";
import {
  cn,
  fmtCompact,
  fmtInt,
  fmtMoney,
  fmtNanoMoney,
  UTC_WINDOW_HINT,
} from "@/lib/utils";
import {
  type AdminUsageSummary,
  type ModelCostLine,
  type UsageWindow,
  fetchUsageSummary,
} from "@/services/adminUsage";
import { errorMessage } from "@/services/api";
import { Coins, RefreshCw } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * 供给 · 成本: platform-wide usage (former 分析·成本). Health pulse lives on 总览;
 * credential pool on 供给·额度. Only this lens fetches.
 */
export function AnalyticsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [idInput, setIdInput] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [costLoading, setCostLoading] = useState(false);

  const openReplay = (conversationId: string) => {
    navigate(`/replay/${conversationId}`, { state: { from: location.pathname } });
  };

  const openUser = (userId: string) => {
    navigate(`/users/${userId}`, { state: { from: location.pathname } });
  };

  const submitReplay = (e: FormEvent) => {
    e.preventDefault();
    const id = idInput.trim();
    if (id) openReplay(id);
  };

  return (
    <Page>
      <PageHeader
        title="供给"
        note={UTC_WINDOW_HINT}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={costLoading}
            aria-label="刷新"
          >
            <RefreshCw size={14} className={cn(costLoading && "animate-spin")} />
          </Button>
        }
        filters={
          <>
            <form onSubmit={submitReplay} className="flex items-center gap-2">
              <Input
                value={idInput}
                onChange={(e) => setIdInput(e.target.value)}
                placeholder="会话 ID 复盘…"
                aria-label="按会话 ID 复盘"
                className="w-48"
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={!idInput.trim()}
              >
                复盘
              </Button>
            </form>
          </>
        }
      />

      <CostPanel
        reloadKey={reloadKey}
        onLoadingChange={setCostLoading}
        onOpenUser={openUser}
      />
    </Page>
  );
}

/** First paint of either lens: two window cards, a trend block and a table. */
function PanelSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TableSkeleton rows={4} columns={2} />
        <TableSkeleton rows={4} columns={2} />
      </div>
      <TableSkeleton rows={5} columns={7} />
      <TableSkeleton rows={6} columns={4} />
    </div>
  );
}

function CostPanel({
  reloadKey,
  onLoadingChange,
  onOpenUser,
}: {
  reloadKey: number;
  onLoadingChange: (loading: boolean) => void;
  onOpenUser: (userId: string) => void;
}) {
  const [data, setData] = useState<AdminUsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    onLoadingChange(true);
    setError(null);
    try {
      const usageResult = await fetchUsageSummary();
      setData(usageResult);
    } catch (e) {
      setData(null);
      setError(errorMessage(e));
    } finally {
      setLoading(false);
      onLoadingChange(false);
    }
  }, [onLoadingChange]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  if (!data) {
    return loading ? (
      <PanelSkeleton />
    ) : (
      <ErrorState message={error ?? "加载失败"} onRetry={() => void load()} />
    );
  }

  // 行级金额不带 currency——同一账本窗口内币种唯一（产品卖价 CNY），无汇率换算。
  const billedCurrency = data.month.cost.currency;

  return (
    <div className="flex flex-col gap-5">
      {error && <StaleDataNotice message={error} onRetry={() => void load()} />}

      <Refreshing active={loading} className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <CostWindowCard label="今日" window={data.today} />
          <CostWindowCard label="本月" window={data.month} />
        </div>

        <Card>
          <SectionHeader
            title="近 7 日成本趋势"
            description={`每日记账成本（UTC 日切 · ${billedCurrency}）`}
          />
          <div className="p-5">
            <CostTrendBars
              data={data.recent_daily_cost}
              currency={billedCurrency}
            />
          </div>
        </Card>

        <Card className="overflow-hidden">
          <SectionHeader
            title="本月各模型用量"
            description="全站按 call 明细聚合（cost_calls · 成本降序）"
          />
          <TableFrame minWidth={760} className="rounded-none border-0">
            <THead>
              <Th>模型</Th>
              <Th align="right">调用次数</Th>
              <Th align="right">Tokens</Th>
              <Th align="right">本月成本（{billedCurrency}）</Th>
            </THead>
            <tbody>
              {data.month_by_model.map((row: ModelCostLine) => (
                <TableRow key={row.model}>
                  <Td className="font-medium text-foreground">
                    {row.model || "（未标注）"}
                  </Td>
                  <Td align="right" className="text-muted-foreground tabular-nums">
                    {fmtInt(row.calls)}
                  </Td>
                  <Td align="right" className="text-muted-foreground tabular-nums">
                    {fmtCompact(row.tokens_total)}
                  </Td>
                  <Td
                    align="right"
                    className="font-medium text-foreground tabular-nums"
                  >
                    {fmtNanoMoney(row.cost_total, billedCurrency)}
                  </Td>
                </TableRow>
              ))}
              {data.month_by_model.length === 0 && (
                <TableMessageRow colSpan={4}>
                  <EmptyState
                    icon={Coins}
                    title="本月暂无模型调用记录"
                    className="py-0"
                  />
                </TableMessageRow>
              )}
            </tbody>
          </TableFrame>
        </Card>

        <Card className="overflow-hidden">
          <SectionHeader
            title="本月 Top 花销用户"
            description="按本月成本降序"
          />
          <TableFrame minWidth={640} className="rounded-none border-0">
            <THead>
              <Th>#</Th>
              <Th>用户</Th>
              <Th align="right">本月成本（{billedCurrency}）</Th>
              <Th align="right">回合数</Th>
            </THead>
            <tbody>
              {data.month_by_user.map((row, i) => (
                <TableRow
                  key={row.user_id}
                  onActivate={() => onOpenUser(row.user_id)}
                  label={`打开用户详情 ${row.display_name || row.email}`}
                >
                  <Td className="text-muted-foreground tabular-nums">{i + 1}</Td>
                  <Td>
                    <div className="font-medium text-foreground">
                      {row.display_name || row.email}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {row.email}
                    </div>
                  </Td>
                  <Td align="right" className="font-medium text-foreground tabular-nums">
                    {fmtNanoMoney(row.cost_total, billedCurrency)}
                  </Td>
                  <Td align="right" className="text-muted-foreground tabular-nums">
                    {fmtInt(row.turns)}
                  </Td>
                </TableRow>
              ))}
              {data.month_by_user.length === 0 && (
                <TableMessageRow colSpan={4}>
                  <EmptyState
                    icon={Coins}
                    title="本月暂无花销记录"
                    className="py-0"
                  />
                </TableMessageRow>
              )}
            </tbody>
          </TableFrame>
        </Card>
      </Refreshing>
    </div>
  );
}

function CostWindowCard({
  label,
  window,
}: {
  label: string;
  window: UsageWindow;
}) {
  // `cny_total` 是后端沿用的旧字段名，实为该 breakdown 自己 `currency` 的主单位。
  return (
    <Card padded>
      <div className="text-muted-foreground text-sm" title={UTC_WINDOW_HINT}>
        {label}总成本（UTC）
      </div>
      <div className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
        {fmtMoney(window.cost.cny_total, window.cost.currency)}
      </div>
      <div className="mt-4 flex items-center gap-6 text-sm">
        <Stat
          label="Token"
          value={fmtCompact(window.usage.input + window.usage.output)}
        />
        <Stat label="请求" value={fmtInt(window.requests)} />
      </div>
    </Card>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div title={hint}>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-0.5 font-medium text-foreground tabular-nums">{value}</div>
    </div>
  );
}
