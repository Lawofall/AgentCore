/**
 * 鉴权桥 IPC 契约 — main ↔ renderer（原 `outbox-contract` 里唯一存活的一层）。
 *
 * Phase 1 拆掉了 Outbox 写回（本地 turn 回写云端的通道 `outbox:{flush,flushTurn,status,synced}`
 * 已随对话壳下线）。但 renderer 摸不到 httpOnly cookie，静默刷新与 cookie 落盘只在主进程可做，
 * 因此这两枚通道保留，命名从 `outbox:*` 改为 `auth:*` 以对上真实职责。
 */

export const AUTH_BRIDGE_CHANNELS = {
  /** Cross-process refresh single-flight — renderer tryRefresh delegates here. */
  authRefresh: "auth:refresh",
  /** Stamp HTTP login cookies with expirationDate and flush sqlite (reopen stay-logged-in). */
  persistAuthCookies: "auth:persistCookies",
} as const;

/**
 * Silent token refresh outcome (main ↔ renderer).
 * - `renewed` — new tokens written; caller may replay / reconnect
 * - `auth_dead` — session is gone (401/403 / missing refresh); drop to login
 * - `transient` — network / 5xx / cookie-write failure; never treat as logout
 */
export type AuthRefreshResult = "renewed" | "auth_dead" | "transient";

export interface AuthBridgeApi {
  /** Main-owned token refresh (single-flight across renderer). */
  authRefresh(): Promise<AuthRefreshResult>;
  /** Re-stamp auth cookies as persistent + flush to disk (Electron). No-op if jar empty. */
  persistAuthCookies(): Promise<void>;
}
