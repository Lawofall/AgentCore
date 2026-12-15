import { isBrowserTool } from "@/lib/browserActivity";
import { useStreamAwareDisclosure } from "@/stores/disclosure";
import type { BrowserDisplay, ProcessStep } from "@/types/events";
import {
  ChevronDown,
  ChevronRight,
  Globe,
  type LucideIcon,
  Monitor,
  X,
} from "lucide-react";
import {
  LiveFlow,
  LiveFlowDots,
  LiveFlowText,
} from "./message-bubble/LiveFlow";
import { toolMeta } from "./message-bubble/constants";
import { toolGroupFaultLabel } from "./toolResult/toolFaultFace";

type ToolStep = Extract<ProcessStep, { kind: "tool" }>;

/** A single browser step's action-verb chrome. Reuses {@link toolMeta} (`browser` +
 * `args.action`) so the per-step verb and the tool row stay in sync; an unknown
 * (newer-backend) verb degrades to a Globe + a Title-cased label. */
function browserActionMeta(action: string): {
  Icon: LucideIcon;
  label: string;
} {
  if (!action) return { Icon: Globe, label: "Step" };
  return toolMeta("browser", { action });
}

/** True when a tool-group is ≥2 consecutive browser steps → render as one activity card
 * (mirrors {@link isWebFetchSourceGroup}). A single browser step stays a normal ToolLine. */
export function isBrowserActivityGroup(tools: ToolStep[]): boolean {
  return tools.length >= 2 && tools.every((t) => isBrowserTool(t.tool_name));
}

/** Narrow a tool step's opaque `display` to a {@link BrowserDisplay} (the DURABLE card
 * data — never sourced from the live-only tool_use_progress). */
export function isBrowserDisplay(d: unknown): d is BrowserDisplay {
  if (!d) return false;
  const x = d as { kind?: unknown; action?: unknown; url?: unknown };
  return (
    x.kind === "browser" &&
    typeof x.action === "string" &&
    typeof x.url === "string"
  );
}

interface BrowserStepView {
  id: string;
  action: string;
  status: ToolStep["status"];
  url: string;
  title?: string;
  frame?: string;
}

/** Verb for a live (no-display) browser step: `display.action` / `args.action` first.
 * Historical `browser_<action>` names fall back to the suffix; never `slice` the
 * unified name `"browser"` (that would yield an empty verb, not an action). */
function browserStepAction(t: ToolStep): string {
  if (isBrowserDisplay(t.display)) return t.display.action;
  const fromArgs =
    typeof t.arguments.action === "string" ? t.arguments.action.trim() : "";
  if (fromArgs) return fromArgs;
  if (t.tool_name.startsWith("browser_")) {
    return t.tool_name.slice("browser_".length);
  }
  return "";
}

/** Build the card's step models FROM each step's durable `display` (so a reload /
 * journal replay rebuilds the card verbatim). A step with no display yet (live, before
 * its tool_use_end) keeps a slot derived from the call — the verb from `display.action`
 * / `args.action` (historical `browser_*` suffix as last resort) and the url from the
 * call arg — so the list doesn't jump when the display lands. */
function browserStepsFromTools(tools: ToolStep[]): BrowserStepView[] {
  return tools.map((t) => {
    if (isBrowserDisplay(t.display)) {
      return {
        id: t.id,
        action: t.display.action,
        status: t.status,
        url: t.display.url,
        title: t.display.title,
        frame: t.display.frame,
      };
    }
    const action = browserStepAction(t);
    const url = typeof t.arguments.url === "string" ? t.arguments.url : "";
    return { id: t.id, action, status: t.status, url };
  });
}

/** One step row inside the activity card: action icon + one subline. */
function BrowserStepRow({
  step,
  index,
}: {
  step: BrowserStepView;
  index: number;
}) {
  const { Icon, label } = browserActionMeta(step.action);
  const subline = browserSubline(step.title, step.url);
  return (
    <LiveFlow
      active={step.status === "running"}
      className="flex items-start gap-3 rounded-lg px-2 py-2"
    >
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border border-dashed bg-muted/30 text-muted-foreground/60">
        <Icon size={16} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm">
          <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {index + 1}
          </span>
          <Icon size={14} className="shrink-0 text-muted-foreground" />
          <span className="font-medium text-foreground">
            <LiveFlowText>{label}</LiveFlowText>
          </span>
          {step.status === "running" && <LiveFlowDots active />}
          {step.status === "error" && (
            <X size={13} className="shrink-0 text-destructive" />
          )}
        </div>
        {subline ? (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {subline}
          </p>
        ) : null}
      </div>
    </LiveFlow>
  );
}

/**
 * Merged view for a tool-group of ≥2 consecutive `browser_*` steps — the browser activity
 * card. Collapses to a bare「浏览器 · N 步」header (aligned with the web_fetch source
 * collection / tool-group chrome); expands into a step list (action + one subline).
 * Card data comes ONLY from each step's durable `display`, so it rebuilds on journal replay.
 * Phase 1 拆除会话级 browser session 与内置浏览器坞后，关键帧缩略图/灯箱一并下线
 * （帧是按会话工作区取 blob 的）；Phase 2 若重建浏览器能力再接回。
 * Reuses WebFetchSourceCollection's `${turnKey}:tgrp:${groupKey}` disclosure key.
 */
export function BrowserActivityCard({
  tools,
  isStreaming,
  turnKey,
  groupKey,
}: {
  tools: ToolStep[];
  isStreaming: boolean;
  turnKey?: string;
  groupKey?: string;
}) {
  const [expanded, toggleExpanded] = useStreamAwareDisclosure(
    turnKey != null && groupKey != null ? `${turnKey}:tgrp:${groupKey}` : null,
    isStreaming,
  );

  const steps = browserStepsFromTools(tools);
  const running = tools.some((t) => t.status === "running");
  const groupFault = !expanded ? toolGroupFaultLabel(tools) : null;
  const count = steps.length;
  const title = `浏览器 · ${count} 步`;

  const headerLive = running && !expanded;

  return (
    <div>
      <LiveFlow active={headerLive} className="mb-2 min-w-0 w-full">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          className="flex min-w-0 w-full items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <Monitor size={14} className="shrink-0" />
          {headerLive && <LiveFlowDots active />}
          <LiveFlowText className="min-w-0 truncate text-left">
            {title}
          </LiveFlowText>
          {groupFault && (
            <span
              data-testid="tool-group-fault"
              className="shrink-0 text-xs text-muted-foreground/70"
            >
              {groupFault}
            </span>
          )}
          {expanded ? (
            <ChevronDown size={14} className="shrink-0" />
          ) : (
            <ChevronRight size={14} className="shrink-0" />
          )}
        </button>
      </LiveFlow>

      {expanded && (
        <div className="flex max-h-[28rem] flex-col gap-0.5 overflow-y-auto pr-1">
          {steps.map((s, i) => (
            <BrowserStepRow key={s.id} step={s} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Single browser step expanded body: leftover facts the title line did not
 * carry (destination URL when the chip is the page title). No second Navigate
 * header; 打开浏览器 stays on the dock tab / `+`.
 * ≥2 consecutive steps → {@link BrowserActivityCard}.
 *
 * Phase 1 不再渲染关键帧（按会话工作区取 blob 的通道随会话拆除）。
 */
export function BrowserResult({ display }: { display: BrowserDisplay }) {
  const extras = browserExpandExtras(display);
  if (!extras) return null;
  return (
    <div className="mt-1">
      <p className="truncate text-xs text-muted-foreground">{extras}</p>
    </div>
  );
}

/** Expanded-card subline: page identity. Title + url when they are distinct;
 * never action restatement / ref / snapshot version. */
export function browserSubline(title?: string, url?: string): string {
  const t = title?.trim() ?? "";
  const u = url?.trim() ?? "";
  if (t && u && t.includes(u)) return t;
  if (t && u) return `${t} · ${u}`;
  return t || u;
}

/** Collapsed ToolLine chip for one browser step: page title, else url.
 * Action restatement (读取页面结构 / 截取当前页面 / 点击元素 ref) stays off the row. */
export function browserResultTail(display: BrowserDisplay): string {
  const title = display.title?.trim() ?? "";
  const url = display.url?.trim() ?? "";
  return title || url;
}

/** True when `tail` already names `url` (trailing-slash variants count as the same). */
function tailHasUrl(tail: string, url: string): boolean {
  if (!url) return true;
  if (tail.includes(url)) return true;
  const stripped = url.replace(/\/+$/, "");
  return stripped.length > 0 && tail.includes(stripped);
}

/** Expand-body facts the title chip did not already carry — typically the URL
 * once Navigate shows the page title. Empty when the title is already the url
 * and there is nothing else to disclose. */
export function browserExpandExtras(display: BrowserDisplay): string {
  const url = display.url?.trim() ?? "";
  if (!url) return "";
  if (tailHasUrl(browserResultTail(display), url)) return "";
  return url;
}

export function browserHasExpandBody(display: BrowserDisplay): boolean {
  return Boolean(browserExpandExtras(display));
}

/** A compact one-line label for a frame / leftover peek (title row uses {@link browserResultTail}). */
export function browserResultPeek(display: BrowserDisplay): string {
  const { label } = browserActionMeta(display.action);
  const tail = browserResultTail(display);
  const line = tail ? `${label} · ${tail}` : label;
  return line.length > 140 ? `${line.slice(0, 140)}…` : line;
}
