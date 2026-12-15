import {
  isNarrowChatRoute,
  shouldHideNarrowChrome,
} from "@/lib/useNarrowLayout";
import { describe, expect, it } from "vitest";

describe("shouldHideNarrowChrome", () => {
  it("keeps chrome on chat / more index", () => {
    for (const path of ["/", "/agents/abc", "/more"]) {
      expect(shouldHideNarrowChrome(path)).toBe(false);
    }
  });

  it("hides chrome on detail and preview surfaces", () => {
    for (const path of [
      "/preview",
      "/preview/foo",
      "/more/account",
      "/legal/tos",
    ]) {
      expect(shouldHideNarrowChrome(path)).toBe(true);
    }
  });
});

describe("isNarrowChatRoute", () => {
  it("matches master entry and a single sub-agent", () => {
    expect(isNarrowChatRoute("/")).toBe(true);
    expect(isNarrowChatRoute("/agents/abc")).toBe(true);
    expect(isNarrowChatRoute("/agents")).toBe(false);
  });

  it("rejects nested paths and other sections", () => {
    expect(isNarrowChatRoute("/agents/abc/files")).toBe(false);
    expect(isNarrowChatRoute("/more")).toBe(false);
  });
});
