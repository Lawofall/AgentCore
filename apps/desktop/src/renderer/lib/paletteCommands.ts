import { APP_PATHS } from "@/lib/appPaths";
import { isNarrowHiddenPaletteId } from "@/lib/narrowProduct";
import { chord } from "@/lib/shortcuts";
import { useSidebarStore } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import {
  BarChart3,
  BookOpen,
  Cpu,
  Globe,
  Info,
  Keyboard,
  type LucideIcon,
  Monitor,
  Moon,
  PanelLeft,
  Plus,
  Radio,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  Unplug,
  UserCog,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { NavigateFunction } from "react-router-dom";

/** Command palette sub-sections (Tier 2). Rendered in this fixed order, each as
 * its own group so actions stay scannable next to the entity search results. */
export type CommandCategory = "操作" | "前往" | "主题";

export const COMMAND_CATEGORY_ORDER: CommandCategory[] = [
  "操作",
  "前往",
  "主题",
];

export function paletteCategoryOrder(): CommandCategory[] {
  return COMMAND_CATEGORY_ORDER;
}

export interface PaletteCommand {
  id: string;
  title: string;
  category: CommandCategory;
  icon: LucideIcon;
  /** Extra match terms (English / aliases) so non-literal queries still hit. */
  keywords?: string[];
  /** Right-aligned key hint, rendered as a `<kbd>` (e.g. a global shortcut). */
  shortcut?: string;
  /** Right-aligned plain hint, e.g. the current value of a toggle. */
  hint?: string;
  /** When true the palette stays open after run. */
  keepOpen?: boolean;
  /** Perform the action. The palette closes itself after this runs unless {@link keepOpen}. */
  run: () => void;
}

/** Snapshot of UI state the command list reflects (so toggle hints / the active
 * theme stay accurate) plus the router's navigate. */
export interface CommandContext {
  navigate: NavigateFunction;
  theme: "light" | "dark" | "system";
  sidebarCollapsed: boolean;
  /** Hide toolbox / conversation-admin commands (窄屏视口政策). */
  restrictNarrow?: boolean;
  /** Hide dark / system theme (窄屏 / Capacitor 仅浅色). */
  forceLightTheme?: boolean;
}

/**
 * Build the Tier 2 command list for the global palette.
 *
 * Pure data (no hooks) so the palette can rebuild it cheaply whenever the
 * reflected state changes; actions reach the stores via `getState()` / the
 * passed `navigate`. Grouped by {@link CommandCategory} at render time.
 */
export function buildPaletteCommands(ctx: CommandContext): PaletteCommand[] {
  const {
    navigate,
    theme,
    sidebarCollapsed,
    restrictNarrow = false,
    forceLightTheme = false,
  } = ctx;
  const go = (path: string) => () => navigate(path);

  const commands: PaletteCommand[] = [
    // ---- 操作 (actions) ----
    {
      id: "create-agent",
      title: "新建 Agent",
      category: "操作",
      icon: Plus,
      keywords: ["new", "create", "agent", "subagent", "xinjian", "创建", "子"],
      run: () => useUIStore.getState().openCreateAgent(),
    },
    {
      id: "toggle-sidebar",
      title: sidebarCollapsed ? "展开侧栏" : "收起侧栏",
      category: "操作",
      icon: PanelLeft,
      keywords: ["sidebar", "toggle", "celan", "shoouqi"],
      shortcut: chord("b"),
      run: () => useSidebarStore.getState().toggleCollapsed(),
    },
    {
      id: "zoom-in",
      title: "放大界面",
      category: "操作",
      icon: ZoomIn,
      keywords: ["zoom", "in", "scale", "fangda", "suofang"],
      shortcut: chord("="),
      run: () => useUIStore.getState().nudgeZoom(1),
    },
    {
      id: "zoom-out",
      title: "缩小界面",
      category: "操作",
      icon: ZoomOut,
      keywords: ["zoom", "out", "scale", "suoxiao", "suofang"],
      shortcut: chord("-"),
      run: () => useUIStore.getState().nudgeZoom(-1),
    },
    {
      id: "zoom-reset",
      title: "恢复默认缩放",
      category: "操作",
      icon: RotateCcw,
      keywords: ["zoom", "reset", "default", "huifu", "moren"],
      shortcut: chord("0"),
      run: () => useUIStore.getState().resetZoom(),
    },

    // ---- 前往 (navigation) ----
    {
      id: "nav-settings",
      title: "设置",
      category: "前往",
      icon: Settings,
      keywords: ["settings", "shezhi", "more"],
      run: go("/more"),
    },
    {
      id: "nav-settings-knowledge",
      title: "设置 · 共享记忆",
      category: "前往",
      icon: BookOpen,
      keywords: [
        "settings",
        "shared",
        "memory",
        "guidelines",
        "gongxiang",
        "jiyi",
        "共享记忆",
        "交代",
      ],
      run: go(APP_PATHS.more.knowledge),
    },
    {
      id: "nav-settings-envelope",
      title: "设置 · 环境信封",
      category: "前往",
      icon: Radio,
      keywords: [
        "settings",
        "envelope",
        "runtime",
        "env",
        "huanjing",
        "xinfeng",
        "环境",
        "信封",
      ],
      run: go(APP_PATHS.more.envelope),
    },
    {
      id: "nav-settings-mcp",
      title: "设置 · MCP 服务",
      category: "前往",
      icon: Unplug,
      keywords: ["settings", "mcp", "stdio", "插头", "服务"],
      run: go(APP_PATHS.more.mcp),
    },
    {
      id: "nav-settings-models",
      title: "设置 · 模型与服务商",
      category: "前往",
      icon: Cpu,
      keywords: [
        "settings",
        "models",
        "moxing",
        "picker",
        "隐藏",
        "yincang",
        "模型",
        "providers",
        "byok",
        "key",
        "api",
        "fuwushang",
        "服务商",
      ],
      run: go(APP_PATHS.more.models),
    },
    {
      id: "nav-settings-search",
      title: "设置 · 联网搜索",
      category: "前往",
      icon: Globe,
      keywords: [
        "settings",
        "search",
        "web",
        "deepseek",
        "lianwang",
        "sousuo",
        "联网",
        "搜索",
      ],
      run: go("/more/search"),
    },
    {
      id: "nav-settings-account",
      title: "设置 · 账户",
      category: "前往",
      icon: UserCog,
      keywords: [
        "settings",
        "account",
        "profile",
        "password",
        "zhanghu",
        "mima",
        "ziliao",
      ],
      run: go("/more/account"),
    },
    {
      id: "nav-settings-usage",
      title: "设置 · 用量",
      category: "前往",
      icon: BarChart3,
      keywords: ["settings", "usage", "billing", "yongliang"],
      run: go("/more/usage"),
    },
    {
      // 原「设置 · 外观」(/more/appearance)：保留 appearance / 外观 关键词，
      // 老肌肉记忆搜「外观」仍落到这里。
      id: "nav-settings-general",
      title: "设置 · 通用",
      category: "前往",
      icon: SlidersHorizontal,
      keywords: [
        "settings",
        "general",
        "appearance",
        "theme",
        "tongyong",
        "waiguan",
        "外观",
        "主题",
        "字号",
        "缩放",
        "zoom",
        "font",
        "发送",
        "通知",
        "enter",
        "send",
      ],
      run: go("/more/general"),
    },
    {
      id: "nav-settings-shortcuts",
      title: "设置 · 快捷键",
      category: "前往",
      icon: Keyboard,
      keywords: ["settings", "shortcuts", "keys", "kuaijiejian"],
      run: go("/more/shortcuts"),
    },
    {
      id: "nav-settings-about",
      title: "设置 · 关于",
      category: "前往",
      icon: Info,
      keywords: ["settings", "about", "version", "guanyu"],
      run: go("/more/about"),
    },

    // ---- 主题 (theme) ----
    {
      id: "theme-light",
      title: "浅色主题",
      category: "主题",
      icon: Sun,
      keywords: ["theme", "light", "qiansec", "qianse"],
      hint: theme === "light" ? "当前" : undefined,
      run: () => useUIStore.getState().setTheme("light"),
    },
    {
      id: "theme-dark",
      title: "深色主题",
      category: "主题",
      icon: Moon,
      keywords: ["theme", "dark", "shense"],
      hint: theme === "dark" ? "当前" : undefined,
      run: () => useUIStore.getState().setTheme("dark"),
    },
    {
      id: "theme-system",
      title: "跟随系统",
      category: "主题",
      icon: Monitor,
      keywords: ["theme", "system", "auto", "genxisuitong"],
      hint: theme === "system" ? "当前" : undefined,
      run: () => useUIStore.getState().setTheme("system"),
    },
  ];

  return commands.filter(
    (cmd) =>
      !isNarrowHiddenPaletteId(cmd.id, { restrictNarrow, forceLightTheme }),
  );
}

/** Local substring matcher: every whitespace-separated token of the query must
 * appear in the command's title / category / keywords (case-insensitive).
 * Commands are filtered client-side — unlike entity hits, which come pre-filtered
 * from the backend search. */
export function commandMatches(cmd: PaletteCommand, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay =
    `${cmd.title} ${cmd.category} ${(cmd.keywords ?? []).join(" ")}`.toLowerCase();
  return q
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => hay.includes(token));
}
