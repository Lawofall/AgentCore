/**
 * Viewport policy for narrow / Capacitor chrome — not physical capabilities.
 * 权威 → 前端技术 §五：窄屏隐藏快捷键等桌面特有配置。
 * 通用露出字号与发送方式（页内藏主题 / 缩放 / 系统通知）。
 * 联网搜索、共享记忆、环境信封、MCP 服务均为设置子页，窄屏可访问。
 */

export const NARROW_HIDDEN_SETTINGS_PATHS = new Set([
  "/more/git",
  "/more/shortcuts",
]);

export const NARROW_HIDDEN_PALETTE_IDS = new Set([
  "toggle-sidebar",
  "open-workspace-terminal",
  "connect-git",
  "open-local-project",
  "grant-readonly-folder",
  "nav-settings-shortcuts",
  "nav-preview",
  "zoom-in",
  "zoom-out",
  "zoom-reset",
]);

const NARROW_HIDDEN_THEME_IDS = new Set(["theme-dark", "theme-system"]);

export function isNarrowBlockedPath(pathname: string): boolean {
  return NARROW_HIDDEN_SETTINGS_PATHS.has(pathname);
}

export function isNarrowHiddenPaletteId(
  id: string,
  opts: { restrictNarrow: boolean; forceLightTheme: boolean },
): boolean {
  if (opts.restrictNarrow && NARROW_HIDDEN_PALETTE_IDS.has(id)) return true;
  if (opts.forceLightTheme && NARROW_HIDDEN_THEME_IDS.has(id)) return true;
  return false;
}

export function narrowBlockedRedirect(pathname: string): string {
  if (NARROW_HIDDEN_SETTINGS_PATHS.has(pathname)) return "/more";
  return "/";
}
