"use client";

import type { ReactNode } from "react";
import { HERO } from "@/content/home";
import { useLang } from "./LangProvider";
import NexusCore from "./NexusCore";
import "./home-hero.css";

export default function HomeHero({ download }: { download: ReactNode }) {
  const { t } = useLang();

  return (
    <section className="story-stage" aria-labelledby="hero-title">
      <div className="story-sky">
        <div className="story-core">
          <NexusCore animated />
        </div>
      </div>
      <div className="story-intro">
        <h1 id="hero-title">{t(HERO.titlePrefix)}<span>{t(HERO.titleEmphasis)}</span></h1>
        <p>{t(HERO.lead)}</p>
        <div className="home-actions">
          {download}
          <a className="demo-link" href="#workspace">
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <circle cx="14" cy="14" r="12.8" stroke="currentColor" strokeWidth="1.5" />
              <path d="M11.2 9.6a.6.6 0 0 1 .9-.52l7 4.38a.63.63 0 0 1 0 1.08l-7 4.38a.6.6 0 0 1-.9-.52z" fill="currentColor" />
            </svg>
            {t(HERO.demo)}
          </a>
        </div>
      </div>
      <div className="story-tools site-width">
        <a className="story-next" href="#workspace">
          <svg width="18" height="20" viewBox="0 0 18 20" fill="none" aria-hidden="true">
            <path d="M9 2v16m-6-6 6 6 6-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t(HERO.explore)}
        </a>
      </div>
    </section>
  );
}
