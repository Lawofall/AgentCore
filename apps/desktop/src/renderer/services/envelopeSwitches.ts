import { api } from "@/services/api";

/** One envelope projection on the assembly page. */
export interface EnvelopeSwitchRow {
  id: string;
  label: string;
  summary: string;
  off: boolean;
}

export interface EnvelopeSwitchboard {
  omitted: string[];
  switches: EnvelopeSwitchRow[];
}

type Listener = () => void;

/** Blank composer only. Null means「还没改过」, create leaves every projection on. */
let composerDraftOmitted: string[] | null = null;
const draftListeners = new Set<Listener>();

function publishDraft(): void {
  for (const listener of draftListeners) listener();
}

export function setComposerDraftOmittedProjections(
  ids: readonly string[] | null,
): void {
  if (ids == null) {
    if (composerDraftOmitted == null) return;
    composerDraftOmitted = null;
  } else {
    composerDraftOmitted = [...ids];
  }
  publishDraft();
}

export function getComposerDraftOmittedProjections(): string[] | null {
  return composerDraftOmitted;
}

export function peekComposerDraftOmittedProjections(): string[] | null {
  return composerDraftOmitted == null ? null : [...composerDraftOmitted];
}

export function subscribeComposerDraftOmittedProjections(
  listener: Listener,
): () => void {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
}

export function __resetEnvelopeSwitchStoresForTests(): void {
  composerDraftOmitted = null;
}

export async function loadAccountEnvelopeSwitches(): Promise<EnvelopeSwitchboard> {
  return api.get<EnvelopeSwitchboard>("/v1/users/me/envelope-switches");
}

export async function saveAccountEnvelopeSwitches(
  omitted: string[],
): Promise<EnvelopeSwitchboard> {
  return api.put<EnvelopeSwitchboard>("/v1/users/me/envelope-switches", {
    omitted,
  });
}

/** Next omit list after flipping one projection. `on` means the line stays. */
export function omittedAfterToggle(
  omitted: readonly string[],
  id: string,
  on: boolean,
): string[] {
  const next = new Set(omitted);
  if (on) next.delete(id);
  else next.add(id);
  return [...next];
}

/**
 * Every projection on, before a conversation exists.
 * Ids match ``PROJECTIONS`` in ``runtime/context/envelope_switches.py``.
 */
export function draftEnvelopeBoard(): EnvelopeSwitchboard {
  return {
    omitted: [],
    switches: [
      {
        id: "runtime_date",
        label: "日期",
        summary: "向 Agent 注入当前本地日期、星期与时区。",
        off: false,
      },
      {
        id: "system",
        label: "系统",
        summary: "向 Agent 注入当前操作系统与默认 Shell，避免写错跨平台命令。",
        off: false,
      },
      {
        id: "interpreters",
        label: "解释器",
        summary:
          "向 Agent 注入本机已安装的常用工具链（Python / Node / pnpm / uv / Git）。",
        off: false,
      },
      {
        id: "git",
        label: "Git",
        summary: "若全局默认工作目录本身为 Git 仓库，向 Agent 注入当前分支。",
        off: false,
      },
    ],
  };
}
