"use client";

import { useEffect, useRef, useState } from "react";
import BrandMark from "@/components/BrandMark";
import { useLang } from "@/components/LangProvider";
import { COMMON_CTA, NAV } from "@/content/home";
import { DOWNLOAD_PAGE_PATH } from "@/lib/download";

export default function SiteHeader({ home = true }: { home?: boolean }) {
  const { lang, t, toggle } = useLang();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const sync = () => setScrolled(window.scrollY > 12);
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    return () => window.removeEventListener("scroll", sync);
  }, []);

  return (
    <header
      className="site-header"
      data-home={home}
      data-glass={scrolled || open}
      data-open={open}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          menu.current?.focus();
        }
      }}
    >
      <div className="site-width">
        <a href="/" aria-label="NEXUS" onClick={() => setOpen(false)}>
          <BrandMark size={33} />
        </a>
        <div className="site-controls">
          <button type="button" className="lang-switch" onClick={toggle}
            aria-label={lang === "zh" ? "Switch to English" : "切换为中文"}>
            {lang === "zh" ? "EN" : "中文"}
          </button>
          <a className="btn-ink" href={home ? DOWNLOAD_PAGE_PATH : "/"}>
            {t(home ? COMMON_CTA.downloadDesktop : COMMON_CTA.backHome)}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d={home ? "M3 13 13 3M4 3h9v9" : "M14 8H2m5-5L2 8l5 5"} stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
          <button ref={menu} type="button" className="menu-toggle" aria-label={t(COMMON_CTA.menu)}
            aria-controls="site-nav" aria-expanded={open} onClick={() => setOpen(!open)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d={open ? "M5 5l14 14M5 19 19 5" : "M3 8h18M3 16h18"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <nav id="site-nav" aria-label={t(COMMON_CTA.menu)}>
          {NAV.map((item) => (
            <a key={item.href} href={home ? item.href : `/${item.href}`} onClick={() => setOpen(false)}>
              {t(item.label)}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
