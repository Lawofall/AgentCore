import { startAndroidUpdates } from "@/lib/androidUpdates";
import { bindAppNavigate } from "@/lib/appNavigate";
import { AssemblyMcpBridge } from "@/lib/assemblyMcp";
import { isWebClient } from "@/lib/capabilities";
import { NarrowLayoutProvider, useNarrowLayoutState } from "@/lib/narrowLayout";
import { startShellPresence } from "@/lib/nativeNotification";
import {
  GLOBAL_SHORTCUTS,
  resolveShortcutKey,
  shouldRunGlobalShortcut,
} from "@/lib/shortcuts";
import { useApplyTheme } from "@/lib/theme";
import { useApplyAppearance } from "@/lib/useApplyAppearance";
import { agentStreamManager } from "@/services/agentStream";
import { primeDeviceId } from "@/services/deviceIdentity";
import { startRealtime, stopRealtime } from "@/services/realtime";
import { startServerHealthMonitor } from "@/services/serverHealth";
import { useAgentStore } from "@/stores/agents";
import { useProductNoticesStore } from "@/stores/productNotices";
import { useSidePanelStore } from "@/stores/sidePanel";
import { startUpdates } from "@/stores/updates";
import { useUsageStore } from "@/stores/usage";
import { useEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { CreateAgentDialog } from "@/components/agent/CreateAgentDialog";
import { Sidebar } from "../sidebar/Sidebar";
import { CommandPalette } from "./CommandPalette";
import { ForceUpdateGate } from "./ForceUpdateGate";
import { NarrowTopBar } from "./NarrowTopBar";
import { OutdatedAndroidBanner } from "./OutdatedAndroidBanner";
import { ProductNoticeBanner } from "./ProductNoticeBanner";
import { ProductNoticeModal } from "./ProductNoticeModal";
import { TitleBar } from "./TitleBar";
import { UpdateAvailableDialog } from "./UpdateAvailableDialog";

export function AppShell() {
  return (
    <NarrowLayoutProvider>
      <AppShellFrame />
    </NarrowLayoutProvider>
  );
}

function AppShellFrame() {
  const { isNarrow, conversationDrawerOpen, setConversationDrawerOpen } =
    useNarrowLayoutState();
  // 窄屏 / Capacitor：不上 OS/应用内浮窗（产品页单树；勿从 capabilities 引 isNativeRuntime）。
  const floatsDisabled = isNarrow || window.__NATIVE__ === true;
  // Apply the persisted theme to the DOM and keep it in sync with the OS while
  // set to 跟随系统 (the store only holds the value; this is its sole applier).
  // 窄屏 / Capacitor 仅浅色（前端技术 §五）。
  useApplyTheme(floatsDisabled);
  useApplyAppearance(floatsDisabled);

  useEffect(() => {
    if (!floatsDisabled) return;
    useSidePanelStore.getState().clearFloats();
  }, [floatsDisabled]);

  useEffect(() => {
    if (!isNarrow || !conversationDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setConversationDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isNarrow, conversationDrawerOpen, setConversationDrawerOpen]);

  // Load the account usage summary once on mount so the 用量 dashboard has a
  // warm snapshot before the user opens it. Best-effort: soft error on failure.
  useEffect(() => {
    void useUsageStore.getState().fetchSummary();
  }, []);

  // Open the per-user realtime firehose for the whole authenticated session
  // (通知与实时通道.md §二). It lives at the shell, not on any one page, so
  // account-level signals land even while the user is elsewhere; it self-manages
  // 401→refresh→reconnect and re-syncs on each (re)connect. Priming the device id
  // here means the very first turn already carries `X-Client-Device`.
  useEffect(() => {
    primeDeviceId();
    startRealtime();
    return () => {
      stopRealtime();
      agentStreamManager.resetAll();
      useAgentStore.getState().reset();
    };
  }, []);

  // Product notices (全局公告 banner + modal) — soft-poll; skip offline preview.
  useEffect(() => {
    if (typeof window !== "undefined" && window.__WEB_PREVIEW__) return;
    return useProductNoticesStore.getState().startPolling();
  }, []);

  // Ambient backend-connectivity heartbeat (probes /readyz) so the composer can
  // show whether the server is reachable *before* the user sends — offline preview
  // has no backend, so skip it there. Lives at the shell so it spans the whole
  // authenticated session regardless of route.
  useEffect(() => {
    if (typeof window !== "undefined" && window.__WEB_PREVIEW__) return;
    return startServerHealthMonitor();
  }, []);

  // Auto-update lives at the shell so the consent dialog / "打开安装包" toast (and
  // 关于 page status) stay live regardless of route. Main process schedules checks;
  // download starts only after the user confirms (发布与门禁.md §1.6).
  useEffect(() => startUpdates(), []);
  useEffect(() => startAndroidUpdates(), []);

  // 环境感知 (前端UX设计.md §一): 壳 × 场面选出口。订阅挂在壳上，跨路由常驻。
  useEffect(() => startShellPresence(), []);

  // 点击 OS 系统通知时直接跳转到对应 Agent
  useEffect(() => {
    const api =
      typeof window !== "undefined" ? window.notificationApi : undefined;
    if (!api?.onClicked) return;
    return api.onClicked(({ conversationId }) => {
      if (!conversationId) return;
      const masterId = useAgentStore.getState().masterId;
      navigateRef.current(
        conversationId === masterId ? "/" : `/agents/${conversationId}`,
      );
    });
  }, []);

  // Global keyboard shortcuts (§二) — dispatched off the single-source table in
  // lib/shortcuts.ts (also rendered by the 快捷键 settings page, so behavior and
  // the documented chord never drift). Chords yield to editable focus except
  // those marked allowInEditable (Cmd/Ctrl+K, Ctrl/Cmd+1–9); navigate is
  // read via a ref so the effect needn't resubscribe on every route change.
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    bindAppNavigate(navigate);
    return () => bindAppNavigate(null);
  }, [navigate]);

  // 生产 web 客户端不画桌面窗口顶栏（浏览器自带窗口 chrome）——品牌/折叠改由侧栏顶部
  // 承载（见 Sidebar）。搜索假入口两端都在侧栏。
  const webClient = isWebClient();
  const { pathname } = useLocation();
  const isSettingsRoute = pathname.startsWith("/more");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = resolveShortcutKey(e);
      const match = GLOBAL_SHORTCUTS.find((s) => s.keys.includes(key));
      if (!match) return;
      if (!shouldRunGlobalShortcut(match.id, e.target)) return;
      const handled = match.run(navigateRef.current, key);
      if (handled === false) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden">
      {!webClient && !isNarrow && (
        <TitleBar isSettingsRoute={isSettingsRoute} />
      )}
      <AssemblyMcpBridge />
      <OutdatedAndroidBanner />
      <ProductNoticeBanner />
      <NarrowTopBar />

      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-background">
        {!isNarrow && !isSettingsRoute && <Sidebar />}
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          <Outlet />
        </main>
      </div>

      {isNarrow && conversationDrawerOpen && (
        <div className="absolute inset-0 z-40">
          <button
            type="button"
            className="absolute inset-0 bg-overlay"
            aria-label="关闭侧栏"
            onClick={() => setConversationDrawerOpen(false)}
          />
          <Sidebar overlay onDismiss={() => setConversationDrawerOpen(false)} />
        </div>
      )}

      <ProductNoticeModal />
      <UpdateAvailableDialog />
      <ForceUpdateGate />
      <CommandPalette />
      <CreateAgentDialog />
    </div>
  );
}
