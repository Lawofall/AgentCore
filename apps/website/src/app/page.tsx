"use client";

import { useEffect, useState } from "react";
import { useLang } from "@/components/LangProvider";
import HomeHero from "@/components/HomeHero";
import MemoryLayers from "@/components/MemoryLayers";
import NexusCore from "@/components/NexusCore";
import Reveal from "@/components/Reveal";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import UseCases from "@/components/UseCases";
import WorkspacePreview, { type WorkspaceView } from "@/components/WorkspacePreview";
import { CLOSING, COMMON_CTA, FAQ, MEMORY_SECTION } from "@/content/home";
import { PLATFORM_COPY } from "@/content/download";
import { useDesktopRelease } from "@/hooks/useDesktopRelease";
import { DOWNLOAD_PAGE_PATH, detectPlatform, platformsFromArtifacts, type PlatformId } from "@/lib/download";
import "./home.css";

export default function HomePage() {
  const { t } = useLang();
  const { artifacts } = useDesktopRelease();
  const [device, setDevice] = useState<PlatformId | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView>({ task: "master" });
  useEffect(() => setDevice(detectPlatform()), []);

  const platform = platformsFromArtifacts(artifacts).find((item) => item.id === device);
  const installer = platform?.available && platform.url ? platform : null;
  const download = (
    <a href={installer?.url ?? DOWNLOAD_PAGE_PATH} className="site-cta">
      {installer
        ? t(COMMON_CTA.downloadForPlatform).replace("{platform}", PLATFORM_COPY[installer.id].label)
        : t(COMMON_CTA.downloadDesktop)}
      <svg viewBox="0 0 20 20" width="19" height="19" fill="none" aria-hidden="true">
        <path d="M10 2v11m-4-4 4 4 4-4m-11 4v4h14v-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );

  return (
    <>
      <SiteHeader />
      <main className="home">
        <HomeHero download={download} />
        <WorkspacePreview view={workspace} onChange={setWorkspace} />
        <UseCases onSelect={(task) => setWorkspace({ task })} />

        <section id="memory" className="home-section memory-section" aria-labelledby="memory-title">
          <div className="home-width memory-layout">
            <Reveal className="home-heading text-left">
              <span className="section-note">Local memory</span>
              <h2 id="memory-title">{t(MEMORY_SECTION.headline)}</h2>
              <p>{t(MEMORY_SECTION.lead)}</p>
              <ul className="memory-benefits">
                {MEMORY_SECTION.benefits.map((item) => (
                  <li key={item.title.en}>
                    <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="none">
                      <circle cx="10" cy="10" r="9.5" fill="var(--primary-soft)" />
                      <path d="m5.8 10 2.8 2.8 5.6-6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <strong>{t(item.title)}</strong>
                    <span>{t(item.text)}</span>
                  </li>
                ))}
              </ul>
            </Reveal>
            <MemoryLayers />
          </div>
        </section>

        <section className="home-section home-width faq-section" id="faq">
          <Reveal className="home-heading text-left">
            <span className="section-note">FAQ</span>
            <h2>{t(FAQ.title)}</h2>
          </Reveal>
          <div>
            {FAQ.items.map((item, index) => (
              <details key={item.question.en} id={index === 0 ? "architecture" : undefined}>
                <summary>{t(item.question)}</summary>
                <p>{t(item.answer)}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="home-section home-end">
          <div className="home-width">
            <div className="mini-core"><NexusCore /></div>
            <h2>{t(CLOSING.headline)}</h2>
            <div className="home-actions">
              {download}
              <a href={DOWNLOAD_PAGE_PATH} className="demo-link">
                {t(COMMON_CTA.allDownloads)} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
