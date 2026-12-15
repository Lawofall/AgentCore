export const WINDOW_CHANNELS = {
  minimize: "window:minimize",
  maximize: "window:maximize",
  close: "window:close",
  setThemeSource: "window:setThemeSource",
} as const;

export type WindowThemeSource = "light" | "dark" | "system";

export interface WindowApi {
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  /** 同步 Electron `nativeTheme`（标题栏 / 系统控件）到渲染层主题。 */
  setThemeSource: (theme: WindowThemeSource) => void;
}
