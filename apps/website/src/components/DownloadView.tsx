"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLang } from "@/components/LangProvider";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import {
  DOWNLOAD_HERO,
  DOWNLOAD_LABELS,
  FOOTNOTE_SPECS,
  MAC_NOTE,
  PLATFORM_COPY,
  PRIMARY_PLATFORMS,
} from "@/content/download";
import { useDesktopRelease } from "@/hooks/useDesktopRelease";
import {
  RELEASES_LATEST,
  WEB_APP_URL,
  detectPlatform,
  platformsFromArtifacts,
  type PlatformId,
} from "@/lib/download";

function DownloadIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M8 2.25v7.5m0 0L4.75 6.5M8 9.75 11.25 6.5M2.75 11.5v1.25a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1V11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlatformIcon({ id, size = 18 }: { id: PlatformId; size?: number }) {
  if (id === "win") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 18 18"
        fill="currentColor"
        aria-hidden="true"
        className="shrink-0"
      >
        <path d="M2.25 3.65 8.2 2.8v5.6H2.25V3.65Zm6.95-.98 6.55-.92v6.65H9.2V2.67ZM2.25 9.6H8.2v5.6l-5.95-.85V9.6Zm6.95 0h6.55v6.65l-6.55-.92V9.6Z" />
      </svg>
    );
  }
  if (id === "mac") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 18 18"
        fill="currentColor"
        aria-hidden="true"
        className="shrink-0"
      >
        <path d="M12.33 9.57c-.02-1.8 1.47-2.67 1.54-2.71-.84-1.23-2.15-1.39-2.61-1.41-1.1-.11-2.17.66-2.73.66-.57 0-1.43-.64-2.36-.62-1.2.02-2.32.7-2.94 1.78-1.27 2.2-.32 5.44.9 7.22.6.87 1.32 1.84 2.26 1.81.91-.04 1.26-.58 2.36-.58 1.09 0 1.41.58 2.37.56.98-.02 1.6-.88 2.19-1.75.7-1.01.98-2 1-2.05-.02-.01-1.96-.75-1.98-2.91ZM10.56 4.24c.5-.61.84-1.45.75-2.29-.72.03-1.61.48-2.12 1.08-.46.53-.87 1.4-.76 2.22.81.06 1.63-.41 2.13-1.01Z" />
      </svg>
    );
  }
  if (id === "android") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 18 18"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M5.4 5.1 4.1 3.1m8.5 2 1.3-2M3.25 12.25a5.75 5.75 0 0 1 11.5 0v.75H3.25v-.75Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="6.85" cy="9.9" r="0.85" fill="currentColor" />
        <circle cx="11.15" cy="9.9" r="0.85" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="2.25"
        y="3.25"
        width="13.5"
        height="11.5"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="m5.5 7.25 2.25 1.75L5.5 10.75M9.5 10.75h3"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CopyCommandPill({ command }: { command: string }) {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = command;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5">
      <code className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-xs text-foreground">
        {command}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-xs transition-colors ${
          copied
            ? "border-success/30 bg-success-soft text-success"
            : "border-border bg-background text-muted-foreground hover:border-border-strong hover:text-foreground"
        }`}
      >
        {copied ? "✓" : null}
        <span>{t(copied ? DOWNLOAD_LABELS.copied : DOWNLOAD_LABELS.copy)}</span>
      </button>
    </div>
  );
}

export default function DownloadView() {
  const { t } = useLang();
  const { artifacts } = useDesktopRelease();

  const [detected, setDetected] = useState<PlatformId | null>(null);

  useEffect(() => {
    setDetected(detectPlatform());
  }, []);

  const platforms = useMemo(
    () => platformsFromArtifacts(artifacts),
    [artifacts],
  );
  const byId = useMemo(
    () => Object.fromEntries(platforms.map((p) => [p.id, p])),
    [platforms],
  ) as Record<PlatformId, (typeof platforms)[number]>;

  const primary = detected ? byId[detected] : undefined;
  const primaryCtaLabel = primary
    ? t(DOWNLOAD_HERO.ctaForPlatform).replace(
        "{platform}",
        PLATFORM_COPY[primary.id].label,
      )
    : t(DOWNLOAD_HERO.allPlatforms);

  return (
    <>
      <SiteHeader home={false} />

      <main className="relative overflow-hidden bg-surface pb-16 pt-10 sm:pb-20 sm:pt-14">
        <div
          aria-hidden="true"
          className="paper-grid pointer-events-none absolute inset-x-0 top-0 h-80 opacity-80"
        />

        <div className="relative mx-auto w-[min(60rem,100%-2rem)] sm:w-[min(60rem,100%-3rem)]">
          {/* ── 精简页头 ── */}
          <div className="mx-auto max-w-xl text-center">
            <a
              href={artifacts.releaseNotesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="fade-up inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 font-mono text-xs text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-primary"
              />
              <span>v{artifacts.version}</span>
              <span aria-hidden="true" className="text-border-strong">
                ·
              </span>
              <span>{t(DOWNLOAD_HERO.releaseNotesLink)} ↗</span>
            </a>

            <h1
              className="fade-up m-0 mt-4 text-[clamp(2rem,3.6vw,2.85rem)] font-semibold leading-[1.12] tracking-[-0.03em] text-foreground"
              style={{ animationDelay: "50ms" }}
            >
              {t(DOWNLOAD_HERO.title)}
            </h1>

            <p
              className="fade-up m-0 mt-2.5 text-base text-muted-foreground"
              style={{ animationDelay: "90ms" }}
            >
              {t(DOWNLOAD_HERO.lead)}
            </p>

            <div
              className="fade-up mt-6 flex flex-wrap items-center justify-center gap-3"
              style={{ animationDelay: "130ms" }}
            >
              {primary?.available && primary.url ? (
                <a
                  href={primary.url}
                  className="site-cta min-h-11 px-6 py-2.5 text-sm"
                >
                  <DownloadIcon />
                  <span>{primaryCtaLabel}</span>
                </a>
              ) : (
                <a
                  href="#platforms"
                  className="site-cta min-h-11 px-6 py-2.5 text-sm"
                >
                  <span>{t(DOWNLOAD_HERO.allPlatforms)}</span>
                </a>
              )}

              <a
                href={WEB_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-paper min-h-11 px-5 text-sm"
              >
                <span>{t(DOWNLOAD_HERO.openWebApp)}</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>

          {/* ── 一体化发丝线三联平台栏 ── */}
          <section
            id="platforms"
            className="fade-up mt-10 scroll-mt-20 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-card)] sm:mt-12"
            style={{ animationDelay: "170ms" }}
          >
            <div className="grid divide-y divide-border-subtle md:grid-cols-3 md:divide-x md:divide-y-0">
              {PRIMARY_PLATFORMS.map((id) => {
                const p = byId[id];
                const copy = PLATFORM_COPY[id];
                const isCurrent = detected === id;
                const ready = Boolean(p?.available && p?.url);

                return (
                  <div
                    key={id}
                    className={`relative flex flex-col justify-between gap-5 p-5 sm:p-6 ${
                      isCurrent ? "bg-primary-soft/25" : "bg-surface"
                    }`}
                  >
                    {isCurrent ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-0.5 bg-primary"
                      />
                    ) : null}

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 text-foreground">
                          <PlatformIcon id={id} />
                          <span className="text-base font-semibold">
                            {copy.label}
                          </span>
                        </div>

                        {isCurrent ? (
                          <span className="rounded-full bg-primary-soft px-2.5 py-0.5 font-mono text-xs font-medium text-primary">
                            {t(DOWNLOAD_LABELS.currentDevice)}
                          </span>
                        ) : null}
                      </div>

                      <p className="m-0 mt-2.5 font-mono text-xs text-muted-foreground">
                        {t(copy.spec)}
                      </p>
                    </div>

                    <div>
                      {ready && p?.url ? (
                        <a
                          href={p.url}
                          className={`group flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition-colors ${
                            isCurrent
                              ? "border-primary/35 bg-surface hover:border-primary/60 hover:bg-primary-soft/30"
                              : "border-border bg-background hover:border-border-strong hover:bg-surface-subtle"
                          }`}
                        >
                          <span className="min-w-0 truncate font-mono text-xs text-ink-secondary">
                            {p.fileLabel}
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
                              isCurrent ? "text-primary" : "text-foreground"
                            }`}
                          >
                            <span>{t(DOWNLOAD_LABELS.download)}</span>
                            <span
                              aria-hidden="true"
                              className="transition-transform group-hover:translate-y-0.5"
                            >
                              ↓
                            </span>
                          </span>
                        </a>
                      ) : (
                        <div className="rounded-lg border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 font-mono text-xs text-ink-faint">
                          {t(DOWNLOAD_LABELS.notReleased)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 底部附注条：Linux + 历史版本 */}
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border-subtle bg-background/70 px-5 py-3 text-xs sm:px-6">
              <div className="flex items-center gap-2 text-ink-faint">
                <PlatformIcon id="linux" size={14} />
                <span className="font-medium text-muted-foreground">
                  {PLATFORM_COPY.linux.label}
                </span>
                <span className="font-mono">
                  {t(PLATFORM_COPY.linux.spec)} ·{" "}
                  {t(DOWNLOAD_LABELS.comingSoon)}
                </span>
              </div>

              <a
                href={RELEASES_LATEST}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t(DOWNLOAD_LABELS.history)}</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          </section>

          {/* ── 唯一必要实操提示：macOS 未签名解除隔离 ── */}
          <div className="mt-5 flex flex-col justify-between gap-3 rounded-xl border border-border-subtle bg-background px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
            <div className="text-xs leading-relaxed text-muted-foreground">
              <span className="font-medium text-foreground">
                {t(MAC_NOTE.label)}
              </span>
              <span aria-hidden="true" className="mx-2 text-border-strong">
                ·
              </span>
              <span>{t(MAC_NOTE.text)}</span>
            </div>
            <CopyCommandPill command={MAC_NOTE.command} />
          </div>

          {/* ── 极简规格注脚 ── */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-center font-mono text-xs text-ink-faint">
            {FOOTNOTE_SPECS.map((item, idx) => (
              <span key={item.zh} className="inline-flex items-center gap-4">
                {idx > 0 ? (
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                ) : null}
                <span>{t(item)}</span>
              </span>
            ))}
          </div>
        </div>
      </main>

      <SiteFooter home={false} />
    </>
  );
}
