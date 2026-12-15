import { logout } from "@/services/auth";
import { useAuthStore } from "@/stores/auth";

/**
 * End the current session and drop to the login screen.
 *
 * The server revoke is best-effort — `logout()` never rethrows — but keep the
 * guard so a future rejection can never strand the app on the previous user's
 * session. The client-side state is cleared either way, which is the part this
 * process actually owns.
 *
 * Shared by 账户设置's 退出登录 button and 登录设备's current-device row so both
 * follow one path instead of duplicating the clear-state sequence.
 */
export async function signOut(): Promise<void> {
  try {
    await logout();
  } catch {
    /* clear the session client-side regardless of the network result */
  }
  useAuthStore.getState().setUnauthenticated();
}
