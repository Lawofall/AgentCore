"use client";

import BrandMark from "@/components/BrandMark";
import { useLang } from "@/components/LangProvider";
import { COMMON_CTA, FOOTER, NAV } from "@/content/home";
import { useDesktopRelease } from "@/hooks/useDesktopRelease";
import { DOWNLOAD_PAGE_PATH, RELEASES_LATEST } from "@/lib/download";

export default function SiteFooter({ home = true }: { home?: boolean }) {
  const { t } = useLang();
  const { artifacts } = useDesktopRelease();

  return (
    <footer className="border-t border-border bg-surface">
      <div className="editorial-container py-12 sm:py-16">
        <div className="grid gap-10 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <BrandMark size={20} />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted-foreground">
              {t(FOOTER.tagline)}
            </p>
            <p className="mt-4 font-mono text-xs text-ink-faint">
              v{artifacts.version} · {t(FOOTER.license)}
            </p>
          </div>

          <div>
            <p className="mb-3.5 font-mono text-xs uppercase tracking-[0.12em] text-ink-faint">
              {t(FOOTER.links.product)}
            </p>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-sm text-muted-foreground">
              {NAV.map((item) => (
                <li key={item.href}>
                  <a
                    href={home ? item.href : `/${item.href}`}
                    className="transition-colors hover:text-foreground"
                  >
                    {t(item.label)}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="mb-3.5 font-mono text-xs uppercase tracking-[0.12em] text-ink-faint">
              {t(FOOTER.links.resources)}
            </p>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-sm text-muted-foreground">
              <li>
                <a
                  href={DOWNLOAD_PAGE_PATH}
                  className="transition-colors hover:text-foreground"
                >
                  {t(COMMON_CTA.downloadDesktop)}
                </a>
              </li>
              <li>
                <a
                  href={artifacts.releaseNotesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:text-foreground"
                >
                  {t(COMMON_CTA.githubReleases)} (v{artifacts.version}) ↗
                </a>
              </li>
              <li>
                <a
                  href={RELEASES_LATEST}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:text-foreground"
                >
                  GitHub Releases ↗
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col justify-between gap-3 border-t border-border-subtle pt-6 font-mono text-xs text-ink-faint sm:flex-row sm:items-center">
          <span>© {new Date().getFullYear()} NEXUS / AgentCore</span>
          <span>~/.agentcore · Local-First Markdown Workspace</span>
        </div>
      </div>
    </footer>
  );
}
