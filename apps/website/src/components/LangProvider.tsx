"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Lang, T } from "@/content/home";

const STORAGE_KEY = "nexus:lang";

type LangContextValue = {
  lang: Lang;
  t: (value: T) => string;
  toggle: () => void;
};

const LangContext = createContext<LangContextValue | null>(null);

/**
 * 站点双语状态（zh / en）。
 * 静态导出首屏固定以中文渲染，挂载后再同步用户偏好，避免 hydration 不一致。
 */
export default function LangProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [lang, setLang] = useState<Lang>("zh");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "en" || saved === "zh") setLang(saved);
    } catch {
      // ignore storage access errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  }, [lang]);

  const toggle = useCallback(() => {
    setLang((prev) => {
      const next = prev === "zh" ? "en" : "zh";
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage access errors
      }
      return next;
    });
  }, []);

  const value = useMemo<LangContextValue>(
    () => ({ lang, toggle, t: (v: T) => v[lang] }),
    [lang, toggle],
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLang must be used inside <LangProvider>");
  return ctx;
}
