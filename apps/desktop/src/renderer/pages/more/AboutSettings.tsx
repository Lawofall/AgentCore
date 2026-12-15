import { BrandMarkIcon } from "@/components/brand/BrandMark";
import {
  SettingRow,
  SettingsAsync,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import { Button, PageHeader } from "@/components/ui";
import { buttonClassName } from "@/components/ui/button";
import {
  checkAndroidUpdate,
  openAndroidDownload,
  useAndroidUpdates,
} from "@/lib/androidUpdates";
import { APP_PATHS } from "@/lib/appPaths";
import { hasAutoUpdater, isWebRuntime } from "@/lib/capabilities";
import {
  clientGitSha,
  clientVersion,
  formatGitSha,
} from "@/lib/clientBuildInfo";
import { formatDownloadProgress } from "@/lib/format";
import {
  clientChannelLabelZh,
  clientReleaseChannel,
  desktopDownloadUrlForChannel,
  otherChannelDownloadLabel,
  otherChannelDownloadUrl,
} from "@/lib/releaseChannel";
import { type VersionInfo, fetchVersion } from "@/services/system";
import { useUpdatesStore } from "@/stores/updates";
import type { UpdaterStatus } from "@shared/updater-contract";
import { ArrowUpRight, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

/** Human-readable line for each updater phase (发布与门禁.md §1.6). */
function updateStatusText(status: UpdaterStatus): string | undefined {
  switch (status.phase) {
    case "idle":
      return undefined;
    case "unsupported":
      return "开发模式下不检查更新；自动更新仅在安装版中生效。";
    case "checking":
      return "正在检查更新…";
    case "not-available":
      return "已是最新版本。";
    case "available":
      return `发现新版本 ${status.version}，确认后下载安装包。`;
    case "downloading":
      return `正在下载安装包 ${status.version}…（${formatDownloadProgress({
        percent: status.percent,
        transferred: status.transferred,
        total: status.total,
        bytesPerSecond: status.bytesPerSecond,
      })}）`;
    case "downloaded":
      return `安装包 ${status.version} 已下载，打开后按向导完成安装。`;
    case "error":
      return `更新失败：${status.message}`;
  }
}

function AndroidUpdateSection() {
  const status = useAndroidUpdates();
  const busy = status.phase === "checking";
  const desc =
    status.phase === "idle"
      ? "检查并获取最新客户端版本。"
      : status.phase === "checking"
        ? "正在检查更新…"
        : (status.message ?? undefined);

  return (
    <SettingsSection title="软件更新" divided>
      <SettingRow
        label="版本更新"
        description={desc}
        control={
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {status.phase === "available" ? (
              <Button size="sm" onClick={() => openAndroidDownload()}>
                去下载
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={busy || status.phase === "unsupported"}
              icon={
                busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} />
                )
              }
              onClick={() => void checkAndroidUpdate()}
            >
              检查更新
            </Button>
          </div>
        }
      />
    </SettingsSection>
  );
}

/** 软件更新：平面流更新状态与操作行。 */
function UpdateSection() {
  const status = useUpdatesStore((s) => s.status);
  const check = useUpdatesStore((s) => s.check);
  const install = useUpdatesStore((s) => s.install);
  const openUpdateDialog = useUpdatesStore((s) => s.openUpdateDialog);

  const busy = status.phase === "checking" || status.phase === "downloading";
  const showDownloadPageLink = status.phase === "error";
  const downloadPageUrl = desktopDownloadUrlForChannel(clientReleaseChannel());

  return (
    <SettingsSection title="软件更新" divided>
      {status.phase === "downloading" ? (
        <div className="space-y-3 py-3">
          <p className="text-xs text-muted-foreground">
            {updateStatusText(status)}
          </p>
          <progress
            className="h-2 w-full overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary"
            value={Math.min(100, status.percent)}
            max={100}
          />
          <Button
            variant="outline"
            size="sm"
            disabled
            icon={<Loader2 size={14} className="animate-spin" />}
          >
            下载中…
          </Button>
        </div>
      ) : (
        <SettingRow
          label="版本更新"
          description={
            updateStatusText(status) ?? "检查桌面端是否有可用更新。"
          }
          control={
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {status.phase === "downloaded" ? (
                <Button size="sm" onClick={() => void install()}>
                  打开安装包
                </Button>
              ) : null}
              {showDownloadPageLink ? (
                <a
                  href={downloadPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClassName({ variant: "primary", size: "sm" })}
                >
                  前往下载页
                </a>
              ) : null}
              {status.phase === "available" ? (
                <Button size="sm" onClick={() => openUpdateDialog()}>
                  查看更新
                </Button>
              ) : null}
              {status.phase !== "downloaded" && status.phase !== "available" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || status.phase === "unsupported"}
                  icon={
                    busy ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )
                  }
                  onClick={() => void check()}
                >
                  检查更新
                </Button>
              ) : null}
              {status.phase === "available" ? (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<RefreshCw size={14} />}
                  onClick={() => void check()}
                >
                  重新检查
                </Button>
              ) : null}
            </div>
          }
        />
      )}
    </SettingsSection>
  );
}

/** 轻量品牌头：直接铺在画布上，去掉外层 Card 框。 */
function BrandBanner() {
  return (
    <div className="flex items-center gap-3.5 py-1">
      <BrandMarkIcon size={34} title="AgentCore" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">
          协作，是更高级的智能。
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">协作智能平台</p>
      </div>
    </div>
  );
}

/** 版本溯源表：标签左、值右，平面分割线排布。 */
function VersionSection() {
  const [info, setInfo] = useState<VersionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchVersion();
        if (!cancelled) setInfo(data);
      } catch {
        if (!cancelled) setError("获取版本信息失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const gitSha = clientGitSha();

  return (
    <SettingsSection title="版本与构建" divided>
      <SettingRow label="客户端版本" value={clientVersion()} />
      <SettingRow
        label="客户端构建"
        value={
          <span className={gitSha !== "unknown" ? "font-mono" : undefined}>
            {formatGitSha(gitSha)}
          </span>
        }
      />
      {!isWebRuntime() ? (
        <SettingRow label="更新通道" value={clientChannelLabelZh()} />
      ) : null}
      <SettingsAsync
        loading={loading}
        error={error}
        size="sm"
        className="py-3"
      >
        {info ? (
          <>
            <SettingRow label="API 版本" value={info.version} />
            <SettingRow
              label="API 构建"
              value={
                <span
                  className={
                    info.gitSha !== "unknown" ? "font-mono" : undefined
                  }
                >
                  {formatGitSha(info.gitSha)}
                </span>
              }
            />
            <SettingRow
              label="API 构建时间"
              value={info.builtAt === "unknown" ? "—" : info.builtAt}
            />
          </>
        ) : null}
      </SettingsAsync>
      {!isWebRuntime() ? (
        <div className="py-3">
          <a
            href={otherChannelDownloadUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline"
          >
            <span>{otherChannelDownloadLabel()}</span>
            <ArrowUpRight size={13} aria-hidden />
          </a>
        </div>
      ) : null}
    </SettingsSection>
  );
}

/**
 * 关于（/more/about）— 品牌、版本溯源、软件更新、法律与合规。
 */
export function AboutSettings() {
  return (
    <div>
      <PageHeader title="关于 AgentCore" />

      <SettingsStack>
        <BrandBanner />

        <VersionSection />

        {hasAutoUpdater() && <UpdateSection />}
        {typeof window !== "undefined" && window.__NATIVE__ === true && (
          <AndroidUpdateSection />
        )}

        <SettingsSection title="法律与合规" divided>
          <Link
            to={APP_PATHS.more.legal.terms}
            className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-3 text-sm text-foreground transition-colors hover:bg-accent/50"
          >
            <span>用户协议</span>
            <ArrowUpRight
              size={14}
              className="shrink-0 text-muted-foreground"
              aria-hidden
            />
          </Link>
          <Link
            to={APP_PATHS.more.legal.privacy}
            className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-3 text-sm text-foreground transition-colors hover:bg-accent/50"
          >
            <span>隐私政策</span>
            <ArrowUpRight
              size={14}
              className="shrink-0 text-muted-foreground"
              aria-hidden
            />
          </Link>
          <SettingRow
            label="意见与投诉"
            description="请通过官网提交意见与合规投诉。"
            control={
              <a
                href="https://fashitianxia.xyz"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-foreground underline-offset-2 hover:underline"
              >
                <span>https://fashitianxia.xyz</span>
                <ArrowUpRight size={13} aria-hidden />
              </a>
            }
          />
        </SettingsSection>
      </SettingsStack>
    </div>
  );
}
