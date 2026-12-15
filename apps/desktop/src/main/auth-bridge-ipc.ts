import { ipcMain } from "electron";
import { AUTH_BRIDGE_CHANNELS } from "@shared/auth-bridge-contract";
import { persistAuthCookies, refreshAccessToken } from "./auth-client";

/**
 * 主进程 ↔ renderer 的**鉴权桥**（原 Outbox IPC 上的两枚通道）。
 *
 * Phase 1 拆掉了 Outbox 写回（本地 turn 回写云端的通道已下线），但「纯 Bearer 刷新
 * access token」与「把 cookie 落盘」仍由主进程代劳：renderer 拿不到 httpOnly cookie，
 * 只在主进程侧可刷新。这层只保留这两件事，不再有 flush / status / synced。
 */
export function registerAuthBridgeIpc(): void {
  ipcMain.handle(AUTH_BRIDGE_CHANNELS.authRefresh, async () =>
    refreshAccessToken(),
  );
  ipcMain.handle(AUTH_BRIDGE_CHANNELS.persistAuthCookies, async () =>
    persistAuthCookies(),
  );
}
