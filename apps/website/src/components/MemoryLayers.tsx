"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useLang } from "@/components/LangProvider";
import { MEMORY_SECTION } from "@/content/home";
import "./memory-layers.css";

const { cards } = MEMORY_SECTION;
const ROTATION_MS = 7000;

export default function MemoryLayers() {
  const { t } = useLang();
  const deck = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReduced(motion.matches);
    syncMotion();
    motion.addEventListener("change", syncMotion);
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.intersectionRatio >= .35);
    }, { threshold: .35 });
    observer.observe(deck.current!);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", syncMotion);
    };
  }, []);

  const rotating = visible && !hovered && !reduced;
  useEffect(() => {
    if (!rotating) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setActive((active + 1) % cards.length);
    }, ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [rotating, active]);

  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (reduced || event.pointerType !== "mouse") return;
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    node.style.setProperty("--dx", `${(event.clientX - rect.left) / rect.width - .5}`);
    node.style.setProperty("--dy", `${(event.clientY - rect.top) / rect.height - .5}`);
  }

  return (
    <div className="memory-layers" role="group" aria-label={t(MEMORY_SECTION.examples)}>
      <div
        className="memory-deck"
        ref={deck}
        onPointerEnter={(event) => setHovered(event.pointerType === "mouse")}
        onPointerMove={tilt}
        onPointerLeave={(event) => {
          setHovered(false);
          event.currentTarget.style.removeProperty("--dx");
          event.currentTarget.style.removeProperty("--dy");
        }}
      >
        {cards.map((card, i) => (
          <article
            key={card.file}
            className="memory-sheet"
            data-depth={(i - active + cards.length) % cards.length}
            aria-hidden={i !== active}
          >
            <header>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                <path d="M5 4a2 2 0 0 1 2-2h7l5 5v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" />
                <path d="M14 2v5h5M9 12h6M9 16h4" />
              </svg>
              <h3>{t(card.title)}</h3>
              <span aria-hidden="true">0{i + 1}</span>
            </header>
            <ul>
              {card.lines.map((line) => <li key={line.en}>{t(line)}</li>)}
            </ul>
            <code>{card.file}</code>
          </article>
        ))}
      </div>
      <div className="memory-controls">
        {cards.map((card, i) => (
          <button
            key={card.file}
            type="button"
            aria-label={t(card.title)}
            title={t(card.title)}
            aria-pressed={active === i}
            onClick={() => setActive(i)}
          >
            <span />
          </button>
        ))}
      </div>
    </div>
  );
}
