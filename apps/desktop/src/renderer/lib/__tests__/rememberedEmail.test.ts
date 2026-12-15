// @vitest-environment jsdom
import {
  UI_STORAGE_PREFIX,
  __clearMemoryUiStorageForTests,
  __setUiStorageBackendForTests,
  uiGet,
} from "@/lib/uiStorage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REMEMBERED_EMAIL_KEY,
  loadRememberedEmail,
  saveRememberedEmail,
} from "../rememberedEmail";

const mem = new Map<string, string>();

beforeEach(() => {
  mem.clear();
  __setUiStorageBackendForTests({
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
    },
    removeItem: (k) => {
      mem.delete(k);
    },
    keys: () => [...mem.keys()],
  });
});

afterEach(() => {
  __setUiStorageBackendForTests(null);
  __clearMemoryUiStorageForTests();
});

describe("rememberedEmail", () => {
  it("returns empty when nothing stored", () => {
    expect(loadRememberedEmail()).toBe("");
  });

  it("round-trips a trimmed email under the namespaced key", () => {
    saveRememberedEmail("  alice@example.com  ");
    expect(loadRememberedEmail()).toBe("alice@example.com");
    expect(uiGet<string>(REMEMBERED_EMAIL_KEY)).toBe("alice@example.com");
    expect(mem.has(`${UI_STORAGE_PREFIX}${REMEMBERED_EMAIL_KEY}`)).toBe(true);
  });

  it("clears storage when saving an empty email", () => {
    saveRememberedEmail("alice@example.com");
    saveRememberedEmail("  ");
    expect(loadRememberedEmail()).toBe("");
    expect(mem.has(`${UI_STORAGE_PREFIX}${REMEMBERED_EMAIL_KEY}`)).toBe(false);
  });

  it("ignores non-string stored values", () => {
    mem.set(
      `${UI_STORAGE_PREFIX}${REMEMBERED_EMAIL_KEY}`,
      JSON.stringify({ user: "alice@example.com" }),
    );
    expect(loadRememberedEmail()).toBe("");
  });

  it("never writes a password-shaped companion key", () => {
    saveRememberedEmail("alice@example.com");
    const keys = [...mem.keys()];
    expect(keys).toEqual([`${UI_STORAGE_PREFIX}${REMEMBERED_EMAIL_KEY}`]);
    expect(keys.some((k) => /password/i.test(k))).toBe(false);
  });
});