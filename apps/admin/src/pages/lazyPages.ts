/**
 * Route-level code splits for the five operator doors.
 *
 * Each page is its own chunk so the console's first paint ships only the shell +
 * 总览. The replay stack (ChatView / conversation-replay / Markdown + highlight)
 * used to ride along in the single bundle; now it loads on `/replay/:id` only.
 *
 * Kept out on purpose: 总览 (landing page), 登录 / 强制改密 / MFA, NotFound —
 * all of them are on a cold start path, so a round trip before paint is a loss.
 */
import { lazy } from "react";

export const UsersPage = lazy(() =>
  import("@/pages/UsersPage").then((m) => ({ default: m.UsersPage })),
);
export const ConversationsPage = lazy(() =>
  import("@/pages/ConversationsPage").then((m) => ({
    default: m.ConversationsPage,
  })),
);
export const ReplayPage = lazy(() =>
  import("@/pages/ReplayPage").then((m) => ({ default: m.ReplayPage })),
);
export const AnalyticsPage = lazy(() =>
  import("@/pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage })),
);
export const AuditPage = lazy(() =>
  import("@/pages/AuditPage").then((m) => ({ default: m.AuditPage })),
);
export const NoticesPage = lazy(() =>
  import("@/pages/NoticesPage").then((m) => ({ default: m.NoticesPage })),
);
export const PlatformQuotaPage = lazy(() =>
  import("@/pages/PlatformQuotaPage").then((m) => ({
    default: m.PlatformQuotaPage,
  })),
);
export const RedemptionCodesPage = lazy(() =>
  import("@/pages/RedemptionCodesPage").then((m) => ({
    default: m.RedemptionCodesPage,
  })),
);
export const AccountPage = lazy(() =>
  import("@/pages/AccountPage").then((m) => ({ default: m.AccountPage })),
);
