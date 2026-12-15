/**
 * Persist the last successful login email so the next sign-in is pre-filled.
 * Password is never stored — OS password managers use autoComplete instead.
 */

import { uiGet, uiSet } from "@/lib/uiStorage";

/** Global uiStorage leaf → `agentcore:remembered-email`. */
export const REMEMBERED_EMAIL_KEY = "remembered-email";

export function loadRememberedEmail(): string {
  const raw = uiGet<unknown>(REMEMBERED_EMAIL_KEY);
  return typeof raw === "string" ? raw.trim() : "";
}

export function saveRememberedEmail(email: string): void {
  const trimmed = email.trim();
  if (!trimmed) {
    uiSet(REMEMBERED_EMAIL_KEY, undefined);
    return;
  }
  uiSet(REMEMBERED_EMAIL_KEY, trimmed);
}