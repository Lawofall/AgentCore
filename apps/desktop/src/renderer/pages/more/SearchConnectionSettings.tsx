import {
  SettingsAsync,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import { Button, ConfirmDialog, PageHeader } from "@/components/ui";
import { buttonClassName } from "@/components/ui/button";
import { APP_PATHS } from "@/lib/appPaths";
import { notifyError } from "@/lib/toast";
import { ApiError } from "@/services/api";
import {
  type SearchConnectionResponse,
  type SearchEngine,
  connectDeepSeekFromProvider,
  disconnectDeepSeek,
  getSearchConnection,
  selectSearchEngine,
} from "@/services/searchConnection";
import { Check } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";

type Slot = NonNullable<SearchConnectionResponse["deepseek"]>;

/**
 * 设置 · 联网搜索（/more/search）— 零卡片平面连接列表。
 */
export function SearchConnectionSettings() {
  const [view, setView] = useState<SearchConnectionResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDisconnect, setPendingDisconnect] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSearchConnection()
      .then((next) => {
        if (!cancelled) setView(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(loadFailure(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = (engine: SearchEngine): void => {
    if (busy || view == null || engine === view.selected) return;
    setBusy(true);
    selectSearchEngine(engine)
      .then(setView)
      .catch((err: unknown) => notifyError(err, "切换搜索失败"))
      .finally(() => setBusy(false));
  };

  const connectFromProvider = (): void => {
    if (busy) return;
    setBusy(true);
    connectDeepSeekFromProvider()
      .then(setView)
      .catch((err: unknown) => notifyError(err, "连接 DeepSeek 失败"))
      .finally(() => setBusy(false));
  };

  return (
    <div>
      <PageHeader title="联网搜索" />
      <SettingsStack>
        {view == null ? (
          <SettingsAsync
            loading={loadError == null}
            error={loadError ?? undefined}
          />
        ) : (
          <SettingsSection title="搜索引擎" divided>
            <PlatformRow
              selected={view.selected === "platform"}
              busy={busy}
              onSelect={() => choose("platform")}
            />
            <EngineRow
              label="DeepSeek"
              slot={view.deepseek ?? null}
              providerLabel={view.official_deepseek_provider?.label ?? null}
              selected={view.selected === "deepseek"}
              busy={busy}
              onSelect={() => choose("deepseek")}
              onConnect={connectFromProvider}
              onDisconnect={() => setPendingDisconnect(true)}
            />
          </SettingsSection>
        )}
      </SettingsStack>
      <ConfirmDialog
        open={pendingDisconnect}
        onOpenChange={(open) => {
          if (!open) setPendingDisconnect(false);
        }}
        title="断开这个搜索服务？"
        description={
          view?.selected === "deepseek"
            ? "断开后，联网搜索改回平台搜索。"
            : "当前正在使用的搜索不变。"
        }
        confirmLabel="断开"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          setBusy(true);
          disconnectDeepSeek()
            .then((next) => {
              setPendingDisconnect(false);
              setView(next);
            })
            .catch((err: unknown) => notifyError(err, "断开搜索服务失败"))
            .finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function PlatformRow({
  selected,
  busy,
  onSelect,
}: {
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
}) {
  return (
    <EngineFlatRow
      label="平台搜索"
      description="平台代付的联网搜索，开箱可用"
      selected={selected}
      actions={
        selected ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label="选用平台搜索"
            onClick={onSelect}
          >
            选用
          </Button>
        )
      }
    />
  );
}

function EngineRow({
  label,
  slot,
  providerLabel,
  selected,
  busy,
  onSelect,
  onConnect,
  onDisconnect,
}: {
  label: string;
  slot: Slot | null;
  providerLabel: string | null;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const reconnect = slot?.status === "needs_reconnect";
  const hasProvider = providerLabel != null;
  const emptyHint = hasProvider
    ? `用已连接的服务商「${providerLabel}」的 Key`
    : "请在「模型与服务商」中接入官方 DeepSeek";
  const actions =
    slot == null ? (
      hasProvider ? (
        <Button
          type="button"
          size="sm"
          disabled={busy}
          aria-label={`连接 ${label}`}
          onClick={onConnect}
        >
          连接
        </Button>
      ) : (
        <ProvidersLink />
      )
    ) : (
      <>
        {!selected && !reconnect ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`选用 ${label}`}
            onClick={onSelect}
          >
            选用
          </Button>
        ) : null}
        {reconnect ? (
          hasProvider ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`重新连接 ${label}`}
              onClick={onConnect}
            >
              重新连接
            </Button>
          ) : (
            <ProvidersLink />
          )
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={`断开 ${label}`}
          onClick={onDisconnect}
        >
          断开
        </Button>
      </>
    );

  return (
    <EngineFlatRow
      label={label}
      description={
        slot == null ? emptyHint : slotDescription(slot, providerLabel)
      }
      selected={selected}
      actions={actions}
    />
  );
}

function ProvidersLink() {
  return (
    <Link
      to={APP_PATHS.more.models}
      className={buttonClassName({ variant: "outline", size: "sm" })}
    >
      管理服务商
    </Link>
  );
}

function EngineFlatRow({
  label,
  description,
  selected,
  actions,
}: {
  label: string;
  description: string;
  selected: boolean;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm text-foreground">{label}</p>
          {selected ? (
            <span
              role="img"
              className="inline-flex shrink-0 items-center text-primary"
              aria-label={`当前使用 ${label}`}
            >
              <Check size={15} aria-hidden />
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

function slotDescription(slot: Slot, providerLabel: string | null): string {
  if (slot.status === "needs_reconnect") {
    return slot.message ? `需要重新连接 · ${slot.message}` : "需要重新连接";
  }
  return providerLabel
    ? `来自已连接的服务商 · ${providerLabel}`
    : "来自已连接的服务商";
}

function loadFailure(err: unknown): string {
  if (err instanceof ApiError && err.serverMessage?.trim()) {
    return err.serverMessage;
  }
  return "读取联网搜索设置失败";
}
