/**
 * Persist the last successful login email so the operator does not retype it.
 * Password is never stored.
 */

/** localStorage key — admin-scoped so it never collides with the desktop client. */
export const REMEMBERED_EMAIL_KEY = "agentcore:admin:remembered-email";

export function loadRememberedEmail(): string {
  try {
    const raw = localStorage.getItem(REMEMBERED_EMAIL_KEY);
    return typeof raw === "string" ? raw.trim() : "";
  } catch {
    return "";
  }
}

export function saveRememberedEmail(email: string): void {
  try {
    const trimmed = email.trim();
    if (!trimmed) {
      localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      return;
    }
    localStorage.setItem(REMEMBERED_EMAIL_KEY, trimmed);
  } catch {
    /* private mode / quota — ignore */
  }
}