import { describe, expect, it } from "vitest";
import {
  isNarrowBlockedPath,
  isNarrowHiddenPaletteId,
  narrowBlockedRedirect,
} from "../narrowProduct";

describe("isNarrowBlockedPath", () => {
  it("blocks desktop-only settings", () => {
    expect(isNarrowBlockedPath("/unknown/abc")).toBe(false);
    expect(isNarrowBlockedPath("/more/about")).toBe(false);
    expect(isNarrowBlockedPath("/more/shortcuts")).toBe(true);
    expect(isNarrowBlockedPath("/more/git")).toBe(true);
    expect(isNarrowBlockedPath("/more/general")).toBe(false);
    expect(isNarrowBlockedPath("/more/knowledge")).toBe(false);
    expect(isNarrowBlockedPath("/more/envelope")).toBe(false);
    expect(isNarrowBlockedPath("/more/mcp")).toBe(false);
  });

  it("keeps agents / allowed settings", () => {
    expect(isNarrowBlockedPath("/")).toBe(false);
    expect(isNarrowBlockedPath("/agents/abc")).toBe(false);
    expect(isNarrowBlockedPath("/more")).toBe(false);
    expect(isNarrowBlockedPath("/more/account")).toBe(false);
    expect(isNarrowBlockedPath("/more/about")).toBe(false);
  });
});

describe("narrowBlockedRedirect", () => {
  it("sends hidden settings to /more and the rest home", () => {
    expect(narrowBlockedRedirect("/more/git")).toBe("/more");
    expect(narrowBlockedRedirect("/more/shortcuts")).toBe("/more");
    expect(narrowBlockedRedirect("/other")).toBe("/");
  });
});

describe("isNarrowHiddenPaletteId", () => {
  it("hides desktop-only shortcuts only when restrictNarrow", () => {
    expect(
      isNarrowHiddenPaletteId("nav-settings-shortcuts", {
        restrictNarrow: true,
        forceLightTheme: false,
      }),
    ).toBe(true);
    expect(
      isNarrowHiddenPaletteId("nav-settings-shortcuts", {
        restrictNarrow: false,
        forceLightTheme: false,
      }),
    ).toBe(false);
  });

  it("hides dark theme when forceLightTheme", () => {
    expect(
      isNarrowHiddenPaletteId("theme-dark", {
        restrictNarrow: false,
        forceLightTheme: true,
      }),
    ).toBe(true);
    expect(
      isNarrowHiddenPaletteId("nav-settings-general", {
        restrictNarrow: true,
        forceLightTheme: true,
      }),
    ).toBe(false);
  });

  it("keeps create-agent and 设置 · 通用 on narrow and hides zoom commands", () => {
    expect(
      isNarrowHiddenPaletteId("create-agent", {
        restrictNarrow: true,
        forceLightTheme: false,
      }),
    ).toBe(false);
    expect(
      isNarrowHiddenPaletteId("nav-settings-general", {
        restrictNarrow: true,
        forceLightTheme: false,
      }),
    ).toBe(false);
    expect(
      isNarrowHiddenPaletteId("zoom-in", {
        restrictNarrow: true,
        forceLightTheme: false,
      }),
    ).toBe(true);
  });
});
