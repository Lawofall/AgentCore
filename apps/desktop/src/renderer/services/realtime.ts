import { hasNativeNotification } from "@/lib/capabilities";
import { clientHeaders } from "@/lib/clientBuildInfo";
import {
  isShellPresent,
  showNativeNotification,
} from "@/lib/nativeNotification";
import { bearerAuthHeader, sessionCredentials } from "@/lib/sessionAuth";
import type { AgentLiveState } from "@/services/agents";
import {
  BASE_URL,
  captureCsrf,
  notifyUnauthorized,
  tryRefresh,
} from "@/services/api";
import { useAgentStore } from "@/stores/agents";
import { useUIStore } from "@/stores/ui";

/**
 * Per-user realtime firehose client (account-level signals).
 *
 * One long-lived `GET /v1/realtime` SSE stream carries every "something happened
 * to your account while you were elsewhere" signal. It runs at the app shell for
 * the whole authenticated session, not on any one page.
 *
 * Payloads are signals only — never content. Every consumer re-reads the
 * authoritative state over REST, so a dropped frame costs a refresh, never data.
 *
 * SSE can't refresh a token mid-stream, so this mirrors the POST stream's policy
 * (streamConversation.ts): on a 401, refresh once and reconnect; otherwise drop
 * to login. Transport drops reconnect with capped exponential backoff.
 */

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;

let running = false;
let controller: AbortController | null = null;
let reconnectTimer: number | null = null;
let attempts = 0;

type StreamOutcome = "reconnect" | "stop";

function notifyBackgroundAgent(
  agentId: string,
  title: string,
  body: string,
): void {
  if (!useUIStore.getState().osNotifications) return;
  if (isShellPresent()) return;
  if (hasNativeNotification()) {
    void showNativeNotification(title, body, { conversationId: agentId });
    return;
  }
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission === "granted") {
    try {
      new Notification(title, { body });
    } catch {
      /* ignore notification failure */
    }
  }
}

function handleFrame(frame: string): void {
  const dataLines: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return; // heartbeat comment or event-only frame
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
  } catch {
    return; /* malformed frame — skip */
  }
  const type = payload.type;
  if (type === "agents_changed") {
    void useAgentStore.getState().fetchAgents();
    return;
  }
  if (type === "agent_state") {
    const agentId =
      typeof payload.agent_id === "string" ? payload.agent_id : null;
    const state = payload.state as AgentLiveState | undefined;
    const hasUnread = Boolean(payload.has_unread);
    if (!agentId || !state) return;
    const store = useAgentStore.getState();
    const known = store.agents[agentId];
    if (!known) {
      void store.fetchAgents();
      return;
    }
    const prevState = known.state;
    store.applyRealtimeState(agentId, state, hasUnread);
    if (state === "waiting_user" && prevState !== "waiting_user") {
      notifyBackgroundAgent(
        agentId,
        `${known.name} 需要你的确认`,
        "点击回到应用查看待确认操作或提问。",
      );
    } else if (prevState === "running" && state === "idle" && hasUnread) {
      notifyBackgroundAgent(
        agentId,
        `${known.name} 已完成任务`,
        "点击回到应用查看最新产出。",
      );
    }
  }
}

/** Open the stream and pump frames until it ends; returns how to proceed. */
async function runStream(signal: AbortSignal): Promise<StreamOutcome> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/v1/realtime`, {
      method: "GET",
      credentials: sessionCredentials(),
      headers: {
        Accept: "text/event-stream",
        ...clientHeaders(),
        ...bearerAuthHeader(),
      },
      signal,
    });
    captureCsrf(response); // 全会话长连接，每次重连都是一次刷新令牌的机会
  } catch {
    return "reconnect"; // transport failure (offline / aborted)
  }

  if (response.status === 401) {
    const outcome = await tryRefresh();
    if (outcome === "renewed" || outcome === "transient") return "reconnect";
    notifyUnauthorized();
    return "stop";
  }
  if (!response.ok || !response.body) return "reconnect";

  // Connected: reset backoff. Nothing to catch up here — the snapshot endpoints
  // (fulfill / notices poll) own "what did I miss", not this stream.
  attempts = 0;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) handleFrame(frame);
    }
  } catch {
    return "reconnect"; // read error (incl. abort — caller checks the signal)
  }
  return "reconnect"; // server closed the stream
}

function scheduleReconnect(): void {
  if (!running || reconnectTimer !== null) return;
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
  attempts += 1;
  reconnectTimer = window.setTimeout(
    () => {
      reconnectTimer = null;
      void connect();
    },
    delay + Math.random() * 500,
  );
}

async function connect(): Promise<void> {
  if (!running) return;
  const ac = new AbortController();
  controller = ac;
  let outcome: StreamOutcome = "reconnect";
  try {
    outcome = await runStream(ac.signal);
  } catch {
    outcome = "reconnect";
  }
  if (ac.signal.aborted || !running) return;
  if (outcome === "stop") {
    running = false;
    return;
  }
  scheduleReconnect();
}

/** Open the firehose for the current session (idempotent). */
export function startRealtime(): void {
  if (running) return;
  running = true;
  attempts = 0;
  void connect();
}

/** Close the firehose and cancel any pending reconnect (idempotent). */
export function stopRealtime(): void {
  running = false;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  controller?.abort();
  controller = null;
}
