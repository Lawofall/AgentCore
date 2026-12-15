import { clientHeaders } from "@/lib/clientBuildInfo";
import {
  bearerAuthHeader,
  isBearerAuth,
  sessionCredentials,
} from "@/lib/sessionAuth";
import { notifyError, notifyInfo } from "@/lib/toast";
import {
  type AgentAttachment,
  type AgentQueuedResponse,
  type AgentSseEvent,
  agentsApi,
} from "@/services/agents";
import {
  ApiError,
  BASE_URL,
  captureCsrf,
  getCsrfHeaders,
  isReplayableCsrfRejection,
  notifyUnauthorized,
  tryRefresh,
} from "@/services/api";
import { useAgentStore } from "@/stores/agents";

interface ActiveStreamHandle {
  controller: AbortController;
  readonly: boolean;
}

function toWireAttachments(attachments: AgentAttachment[]) {
  return attachments.map(({ name, path, size_bytes, mime_type }) => ({
    name,
    path,
    ...(size_bytes !== undefined ? { size_bytes } : {}),
    ...(mime_type !== undefined ? { mime_type } : {}),
  }));
}

/** 交给服务端的重发意图：改写这条用户消息，或对它下面那条回复重新生成。 */
export type ResendIntent =
  | { mode: "replace"; content: string; attachments?: AgentAttachment[] }
  | { mode: "regenerate" };

/**
 * Module-level Agent SSE stream manager decoupled from React component lifecycles.
 *
 * Switching pages or unmounting `AgentPage` never aborts an in-flight POST chat stream,
 * keeping background streaming updates flowing directly into `useAgentStore`.
 */
class AgentStreamManager {
  private readonly streams = new Map<string, ActiveStreamHandle>();

  isStreaming(agentId: string): boolean {
    return this.streams.has(agentId);
  }

  async sendMessage(
    agentId: string,
    content: string,
    attachments: AgentAttachment[] = [],
  ): Promise<void> {
    const trimmed = content.trim();
    if (!trimmed && attachments.length === 0) return;

    const store = useAgentStore.getState();
    const localId = store.appendOptimisticUserMessage(
      agentId,
      trimmed,
      attachments,
    );
    store.clearDraft(agentId);

    const wireAttachments = toWireAttachments(attachments);

    const ac = new AbortController();
    const res = await this.fetchAuthed(
      `/v1/agents/${encodeURIComponent(agentId)}/chat`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/json",
        },
        body: JSON.stringify({
          content: trimmed,
          attachments: wireAttachments,
        }),
        signal: ac.signal,
      },
    );

    if (!res) return;

    // 服务端数据是同一个 "user message id"，乐观消息换成真实 id，编辑入口才有东西可打。
    this.adoptUserMessageId(agentId, res, localId);

    // HTTP 202: Agent was already running -> queued behind active turn in FIFO
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status === 202 || contentType.includes("application/json")) {
      const queued = (await res.json()) as AgentQueuedResponse;
      useAgentStore.getState().setQueuedCount(agentId, queued.queued_count);
      if (!this.streams.has(agentId)) {
        void this.attachStream(agentId);
      }
      return;
    }

    if (!res.body) return;
    this.registerStream(agentId, ac, false);
    try {
      await this.pumpSseBody(agentId, res.body);
    } finally {
      this.unregisterStream(agentId, ac);
      await this.followQueuedIfNeeded(agentId);
    }
  }

  /**
   * 编辑重发 / 重新生成：服务端会把锚点之后的历史**物理删掉**，所以本地必须先照着砍一刀，
   * 否则新回复会落在一段已经被删掉的历史下面。请求被拒（409/404/422）时回滚靠重新拉详情，
   * 因为此时服务端什么都没动，真相仍在服务端。
   *
   * 返回是否成功，页面据此决定要不要退出编辑态。
   */
  async resendFrom(
    agentId: string,
    messageId: string,
    intent: ResendIntent,
  ): Promise<boolean> {
    const store = useAgentStore.getState();
    const attachments =
      intent.mode === "replace" ? (intent.attachments ?? []) : [];
    const trimmed = intent.mode === "replace" ? intent.content.trim() : "";
    if (intent.mode === "replace" && !trimmed && attachments.length === 0) {
      return false;
    }

    store.truncateFrom(agentId, messageId);
    const localId =
      intent.mode === "replace"
        ? store.appendOptimisticUserMessage(agentId, trimmed, attachments)
        : null;

    const ac = new AbortController();
    let res: Response | null;
    try {
      res = await this.fetchAuthed(
        `/v1/agents/${encodeURIComponent(agentId)}/messages/${encodeURIComponent(messageId)}/resend`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream, application/json",
          },
          body: JSON.stringify({
            mode: intent.mode,
            content: trimmed,
            attachments: toWireAttachments(attachments),
          }),
          signal: ac.signal,
        },
      );
    } catch (err) {
      await useAgentStore.getState().openAgent(agentId);
      notifyError(
        err,
        intent.mode === "replace" ? "改不了这条消息" : "重新生成失败",
      );
      return false;
    }
    if (!res) {
      await useAgentStore.getState().openAgent(agentId);
      return false;
    }

    if (localId) this.adoptUserMessageId(agentId, res, localId);

    // 作废了后续消息就得说一声——那些内容是真的没了，不能让它悄悄消失。
    const discarded = Number(res.headers.get("x-agent-discarded") ?? "0");
    if (Number.isFinite(discarded) && discarded > 0) {
      notifyInfo(`已作废后面 ${discarded} 条消息`, {
        description:
          "只改对话记录：已写入的文件、已跑的命令、已派的 Agent 都不会撤销。",
      });
    }
    useAgentStore.getState().setSessionError(agentId, null);

    if (!res.body) return true;
    this.registerStream(agentId, ac, false);
    try {
      await this.pumpSseBody(agentId, res.body);
    } finally {
      this.unregisterStream(agentId, ac);
      await this.followQueuedIfNeeded(agentId);
    }
    return true;
  }

  async attachStream(agentId: string): Promise<void> {
    if (this.streams.has(agentId)) return;
    const ac = new AbortController();
    this.registerStream(agentId, ac, true);
    try {
      const res = await this.fetchAuthed(
        `/v1/agents/${encodeURIComponent(agentId)}/stream`,
        {
          method: "GET",
          headers: { Accept: "text/event-stream" },
          signal: ac.signal,
        },
      );
      if (!res || !res.body) return;
      await this.pumpSseBody(agentId, res.body);
    } catch {
      /* aborted or transient network error */
    } finally {
      this.unregisterStream(agentId, ac);
      await this.followQueuedIfNeeded(agentId);
    }
  }

  detachReadonlyStream(agentId: string): void {
    const existing = this.streams.get(agentId);
    if (existing?.readonly) {
      existing.controller.abort();
      this.streams.delete(agentId);
    }
  }

  async stop(agentId: string): Promise<void> {
    await agentsApi.stop(agentId);
  }

  async respondInteraction(
    agentId: string,
    interactionId: string,
    response: Record<string, unknown>,
  ): Promise<void> {
    const store = useAgentStore.getState();
    store.clearPendingInteraction(agentId, interactionId);
    const res = await agentsApi.resolveInteraction(
      agentId,
      interactionId,
      response,
    );
    if (res.mode === "continued") {
      await useAgentStore.getState().openAgent(agentId);
      void this.attachStream(agentId);
    } else if (!this.streams.has(agentId)) {
      void this.attachStream(agentId);
    }
  }

  resetAll(): void {
    for (const handle of this.streams.values()) {
      handle.controller.abort();
    }
    this.streams.clear();
  }

  private adoptUserMessageId(
    agentId: string,
    res: Response,
    localId: string,
  ): void {
    const realId = res.headers.get("x-agent-user-message-id");
    if (realId) {
      useAgentStore.getState().reconcileUserMessageId(agentId, localId, realId);
    }
  }

  private registerStream(
    agentId: string,
    controller: AbortController,
    readonly: boolean,
  ): void {
    const prev = this.streams.get(agentId);
    if (prev?.readonly) {
      prev.controller.abort();
    }
    this.streams.set(agentId, { controller, readonly });
  }

  private unregisterStream(agentId: string, controller: AbortController): void {
    if (this.streams.get(agentId)?.controller === controller) {
      this.streams.delete(agentId);
    }
  }

  private async followQueuedIfNeeded(agentId: string): Promise<void> {
    const slice = useAgentStore.getState().sessions[agentId];
    const ag = useAgentStore.getState().agents[agentId];
    if ((slice && slice.queuedCount > 0) || ag?.state === "running") {
      await useAgentStore.getState().openAgent(agentId);
      const refreshed = useAgentStore.getState().agents[agentId];
      if (
        refreshed &&
        (refreshed.state === "running" || refreshed.queued_count > 0)
      ) {
        void this.attachStream(agentId);
      }
    }
  }

  private async fetchAuthed(
    path: string,
    init: RequestInit,
    retry = false,
  ): Promise<Response | null> {
    const method = (init.method ?? "GET").toUpperCase();
    const response = await fetch(`${BASE_URL}${path}`, {
      credentials: sessionCredentials(),
      ...init,
      headers: {
        ...clientHeaders(),
        ...bearerAuthHeader(),
        ...(isBearerAuth() ? {} : getCsrfHeaders(method)),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    captureCsrf(response);

    if (response.ok) return response;

    if (response.status === 401 && !retry) {
      const outcome = await tryRefresh();
      if (outcome === "renewed") {
        return this.fetchAuthed(path, init, true);
      }
      if (outcome !== "transient") {
        notifyUnauthorized({ reason: "agent_stream_401", path });
      }
      return null;
    }

    const bodyText = await response.text();
    const err = new ApiError(response.status, bodyText, response.headers);
    if (!retry && isReplayableCsrfRejection(response, err)) {
      return this.fetchAuthed(path, init, true);
    }
    throw err;
  }

  private async pumpSseBody(
    agentId: string,
    body: ReadableStream<Uint8Array>,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          this.handleFrame(agentId, frame);
        }
      }
      if (buffer.trim()) {
        this.handleFrame(agentId, buffer);
      }
    } catch {
      /* stream aborted or closed */
    }
  }

  private handleFrame(agentId: string, frame: string): void {
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    try {
      const parsed = JSON.parse(dataLines.join("\n")) as AgentSseEvent;
      if (parsed && typeof parsed.type === "string") {
        useAgentStore.getState().applySseEvent(agentId, parsed);
      }
    } catch {
      /* skip malformed SSE frame */
    }
  }
}

export const agentStreamManager = new AgentStreamManager();
