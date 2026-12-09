/**
 * Product notices (全局公告) — banner + modal, polled at the app shell.
 *
 * Banner close is always available:
 * - ``once`` → server dismiss (不回潮)
 * - ``never`` → session snooze banner only (刷新会话后横幅可再出现)
 *
 * Modal is always ``once`` (server-enforced); close → dismiss, never session-snoozed.
 */

import { logEvent } from "@/lib/log";
import { ApiError } from "@/services/api";
import {
  type ActiveNotice,
  dismissNotice,
  fetchActive,
} from "@/services/notices";
import { create } from "zustand";

const POLL_MS = 60_000;

interface ProductNoticesState {
  banner: ActiveNotice | null;
  modal: ActiveNotice | null;
  /** Banner ids snoozed for this session (``dismiss_policy=never``). */
  sessionSnoozed: string[];
  loading: boolean;
  refresh: () => Promise<void>;
  startPolling: () => () => void;
  dismiss: (id: string) => Promise<void>;
}

function pickBanner(
  banner: ActiveNotice | null | undefined,
  snoozed: string[],
): ActiveNotice | null {
  if (!banner) return null;
  if (snoozed.includes(banner.id)) return null;
  return banner;
}

export const useProductNoticesStore = create<ProductNoticesState>(
  (set, get) => ({
    banner: null,
    modal: null,
    sessionSnoozed: [],
    loading: false,

    refresh: async () => {
      if (get().loading) return;
      set({ loading: true });
      try {
        const res = await fetchActive();
        const snoozed = get().sessionSnoozed;
        set({
          banner: pickBanner(res.banner, snoozed),
          modal: res.modal ?? null,
        });
      } catch {
        // Soft-fail: keep last known notices (backend may not be up yet).
      } finally {
        set({ loading: false });
      }
    },

    startPolling: () => {
      void get().refresh();
      const id = window.setInterval(() => {
        void get().refresh();
      }, POLL_MS);
      return () => window.clearInterval(id);
    },

    dismiss: async (id: string) => {
      const { banner, modal, sessionSnoozed } = get();
      const notice =
        banner?.id === id ? banner : modal?.id === id ? modal : null;

      // Optimistic: clear matching banner / modal immediately.
      const patch: Partial<ProductNoticesState> = {};
      if (banner?.id === id) patch.banner = null;
      if (modal?.id === id) patch.modal = null;
      if (Object.keys(patch).length > 0) set(patch);

      // ``never``: session-snooze banner only (API would 409). Modal is never ``never``.
      if (notice?.dismiss_policy === "never") {
        if (!sessionSnoozed.includes(id)) {
          set({ sessionSnoozed: [...sessionSnoozed, id] });
        }
        return;
      }

      try {
        await dismissNotice(id);
      } catch (err) {
        // Soft-fail: still refresh so server truth wins. The refresh re-shows the
        // notice, so a rejected dismiss looks to the user like "关不掉" with no
        // error anywhere — this log is the only trace ops gets.
        logEvent("warn", "notice.dismiss_failed", {
          notice_id: id,
          surface: notice?.surface,
          status: err instanceof ApiError ? err.status : undefined,
          code: err instanceof ApiError ? err.code : undefined,
        });
      }
      await get().refresh();
    },
  }),
);
