"use client";

import { CASES, type CaseStudy } from "@/content/cases";
import { useLang } from "./LangProvider";
import Reveal from "./Reveal";

function CaseArtwork({ item }: { item: CaseStudy }) {
  const { t } = useLang();
  return (
    <span className="case-art" data-art={item.id} aria-hidden="true">
      <span className="case-sheet">
        {item.id === "research" ? (
          <>
            <small>NEXUS / RESEARCH</small>
            <strong>{t(item.result)}</strong>
            <svg viewBox="0 0 240 100" fill="none" stroke="currentColor">
              <path opacity=".15" d="M0 20h240M0 50h240M0 80h240" />
              <path strokeWidth="3" d="M0 80C30 80 42 30 70 45S105 80 140 47S172 10 200 25L240 6" />
              <circle cx="140" cy="47" r="5" strokeWidth="3" fill="var(--surface)" />
            </svg>
            <span className="case-notes"><i /><i /></span>
          </>
        ) : item.id === "data" ? (
          <>
            <small>WEEKLY ORDERS</small>
            <strong>+24%</strong>
            <span className="case-bars">
              {item.rows.map(({ name, previous, current }) => (
                <span key={name.en}>
                  <i style={{ height: previous / 2 + "%" }} />
                  <i style={{ height: current / 2 + "%" }} />
                </span>
              ))}
            </span>
          </>
        ) : (
          <>
            <small>V2.4 / MARKDOWN</small>
            <strong>{t({ zh: "版本更新说明", en: "Release notes" })}</strong>
            <span className="case-notes"><i /><i /><i /></span>
          </>
        )}
      </span>
    </span>
  );
}

export default function UseCases({ onSelect }: { onSelect: (item: CaseStudy) => void }) {
  const { t } = useLang();
  return (
    <section className="home-section home-width" id="cases" aria-labelledby="cases-title">
      <Reveal className="home-heading text-left">
        <span className="section-note">Use cases</span>
        <h2 id="cases-title">{t(CASES.title)}</h2>
      </Reveal>
      <div className="case-grid">
        {CASES.items.map((item, i) => (
          <Reveal key={item.id} delay={i * 65}>
            <a className="case-link" href="#workspace" onClick={() => onSelect(item)}>
              <CaseArtwork item={item} />
              <span className="case-title">{t(item.title)}</span>
              <span className="case-description">{t(item.description)}</span>
              <span className="case-action">{t(CASES.open)} <span aria-hidden="true">↑</span></span>
            </a>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
