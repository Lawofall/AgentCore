"use client";

import { useLang } from "@/components/LangProvider";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import { COMMON_CTA, NOT_FOUND } from "@/content/home";
import { DOWNLOAD_PAGE_PATH } from "@/lib/download";

export default function NotFoundView() {
  const { t } = useLang();

  return (
    <>
      <SiteHeader home={false} />

      <main className="relative overflow-hidden py-24 sm:py-32">
        <div
          aria-hidden="true"
          className="paper-grid pointer-events-none absolute inset-x-0 top-0 h-[24rem]"
        />
        <div className="editorial-container relative text-center">
          <p className="kicker mb-4 justify-center">
            <span className="kicker-num">404</span>
            <span>{t(NOT_FOUND.eyebrow)}</span>
          </p>
          <h1 className="editorial-h1 mx-auto max-w-[32rem]">
            {t(NOT_FOUND.title)}
          </h1>
          <p className="editorial-lead mx-auto mt-5 max-w-[30rem]">
            {t(NOT_FOUND.lead)}
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a href="/" className="btn-ink w-full sm:w-auto">
              ← {t(COMMON_CTA.backHome)}
            </a>
            <a
              href={DOWNLOAD_PAGE_PATH}
              className="btn-paper w-full sm:w-auto"
            >
              {t(COMMON_CTA.downloadDesktop)}
            </a>
          </div>
        </div>
      </main>

      <SiteFooter home={false} />
    </>
  );
}
