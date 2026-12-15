import { describe, expect, it } from "vitest";
import {
  DESKTOP_LOG_EXCERPT_MAX_EVENTS,
  type SanitizedDesktopLogRecord,
  compactDesktopLogRecordsForPack,
  foldDesktopLogRecords,
  formatDesktopLogRoutineLine,
  hoistDesktopLogEnvelope,
  isRelevantDesktopLogRecord,
  sanitizeDesktopLogLines,
  sanitizeDesktopLogRecord,
} from "../desktop-log-sanitize";

describe("sanitizeDesktopLogRecord", () => {
  it("keeps server_health / sse diagnostic fields", () => {
    expect(
      sanitizeDesktopLogRecord({
        timestamp: "2026-08-17T00:00:00.000Z",
        level: "warn",
        event: "server_health.offline",
        build: "prod",
        version: "1.2.3",
        fields: {
          source: "heartbeat",
          reason: "连不上服务",
          last_ok_at: 1,
          from: "online",
          consecutive_failures: 3,
        },
      }),
    ).toEqual({
      timestamp: "2026-08-17T00:00:00.000Z",
      level: "warn",
      event: "server_health.offline",
      build: "prod",
      version: "1.2.3",
      source: "heartbeat",
      reason: "连不上服务",
      last_ok_at: 1,
      from: "online",
      consecutive_failures: 3,
    });
  });

  it("keeps probe_failed kind / duration / http_status", () => {
    expect(
      sanitizeDesktopLogRecord({
        timestamp: "2026-08-17T00:00:00.000Z",
        level: "debug",
        event: "server_health.probe_failed",
        build: "prod",
        version: "1.2.3",
        fields: {
          consecutive_failures: 1,
          failure_threshold: 3,
          reason: "连不上服务",
          kind: "timeout",
          duration_ms: 10012,
          http_status: 200,
          status: "online",
          last_ok_at: 1,
        },
      }),
    ).toEqual({
      timestamp: "2026-08-17T00:00:00.000Z",
      level: "debug",
      event: "server_health.probe_failed",
      build: "prod",
      version: "1.2.3",
      consecutive_failures: 1,
      failure_threshold: 3,
      reason: "连不上服务",
      kind: "timeout",
      duration_ms: 10012,
      http_status: 200,
      status: "online",
      last_ok_at: 1,
    });
  });

  it("drops conversation body, tokens, and file paths even if present", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "sse.idle_stall",
        fields: {
          conversation_id: "c1",
          content: "用户的整段提问",
          token: "sk-secret",
          authorization: "Bearer abc",
          path: "C:\\\\Users\\\\me\\\\secret.docx",
          filename: "secret.docx",
          message: "should not leave the machine",
        },
      }),
    ).toEqual({
      event: "sse.idle_stall",
      conversation_id: "c1",
    });
  });

  it("drops non-diagnostic events", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "chat.message_send",
        fields: { action: "load_latest_window", conversation_id: "c1" },
      }),
    ).toBeNull();
  });

  it("keeps conversation.slice_diag open_decide warm flag", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "conversation.slice_diag",
        fields: {
          action: "open_decide",
          conversation_id: "c1",
          warm: true,
          message_count: 2,
          is_generating: true,
          has_more_after: false,
          content: "用户提问不应出机",
        },
      }),
    ).toEqual({
      event: "conversation.slice_diag",
      action: "open_decide",
      conversation_id: "c1",
      warm: true,
      message_count: 2,
      is_generating: true,
      has_more_after: false,
    });
  });

  it("keeps conversation.hydrate branch", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "conversation.hydrate",
        fields: {
          conversation_id: "c1",
          branch: "cloud",
          sidecar_live: false,
          cloud_live: false,
          unsynced_count: 0,
          paused_count: 0,
          content: "用户提问不应出机",
        },
      }),
    ).toEqual({
      event: "conversation.hydrate",
      conversation_id: "c1",
      branch: "cloud",
      sidecar_live: false,
      cloud_live: false,
      unsynced_count: 0,
      paused_count: 0,
    });
  });

  it("keeps send.assistant_placeholder reuse/mint ids", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "send.assistant_placeholder",
        fields: {
          conversation_id: "c1",
          optimistic_user_id: "u-opt",
          assistant_id: "a-opt",
          action: "reuse",
          content: "用户提问不应出机",
        },
      }),
    ).toEqual({
      event: "send.assistant_placeholder",
      conversation_id: "c1",
      optimistic_user_id: "u-opt",
      assistant_id: "a-opt",
      action: "reuse",
    });
  });

  it("keeps turn.stream_path overbridge reason fields", () => {
    expect(
      sanitizeDesktopLogRecord({
        event: "turn.stream_path",
        fields: {
          conversation_id: "c1",
          via: "cloud",
          reason: "probe_unhealthy",
          bridging: true,
          root_id: "r1",
          probe_detail: "spawn uv ENOENT",
          subpath: "conversations/c1",
          content: "用户提问不应出机",
        },
      }),
    ).toEqual({
      event: "turn.stream_path",
      conversation_id: "c1",
      via: "cloud",
      reason: "probe_unhealthy",
      bridging: true,
      root_id: "r1",
      probe_detail: "spawn uv ENOENT",
    });
  });

  it("keeps sse.event_dropped enum fields and still strips bodies", () => {
    expect(
      sanitizeDesktopLogRecord({
        timestamp: "2026-08-20T00:00:00.000Z",
        level: "warn",
        event: "sse.event_dropped",
        build: "dev",
        version: "0.9.6",
        fields: {
          conversation_id: "c1",
          event_type: "content_delta",
          turn_phase: "stopping",
          reason: "turn_phase_gate",
          content: "用户的整段提问",
        },
      }),
    ).toEqual({
      timestamp: "2026-08-20T00:00:00.000Z",
      level: "warn",
      event: "sse.event_dropped",
      build: "dev",
      version: "0.9.6",
      conversation_id: "c1",
      event_type: "content_delta",
      turn_phase: "stopping",
      reason: "turn_phase_gate",
    });
  });
});

describe("sanitizeDesktopLogLines", () => {
  it("parses JSONL, drops junk / other conversations, caps the tail", () => {
    const lines = [
      "not-json",
      JSON.stringify({
        event: "server_health.online",
        fields: { since_offline_ms: 12 },
      }),
      JSON.stringify({
        event: "sse.idle_stall",
        fields: { conversation_id: "other" },
      }),
      JSON.stringify({
        event: "sse.idle_stall",
        fields: { conversation_id: "mine", content: "秘密正文" },
      }),
    ];
    const out = sanitizeDesktopLogLines(`partial-prefix\n${lines.join("\n")}`, {
      conversationId: "mine",
    });
    expect(out.map((line) => JSON.parse(line))).toEqual([
      { event: "server_health.online", since_offline_ms: 12 },
      { event: "sse.idle_stall", conversation_id: "mine" },
    ]);
    expect(out.join("\n")).not.toContain("秘密正文");
  });

  it("keeps server_health lines that have no conversation_id when packing a chat", () => {
    expect(
      isRelevantDesktopLogRecord(
        { event: "server_health.offline", source: "heartbeat" },
        "mine",
      ),
    ).toBe(true);
    expect(
      isRelevantDesktopLogRecord(
        { event: "sse.idle_stall", conversation_id: "other" },
        "mine",
      ),
    ).toBe(false);
    expect(
      isRelevantDesktopLogRecord(
        { event: "sse.forced_transport_drop" },
        "mine",
      ),
    ).toBe(true);
  });

  it("does not drop an early server_health.offline under a flood of scoped retries", () => {
    const rows = [
      JSON.stringify({
        event: "server_health.offline",
        fields: { source: "heartbeat" },
      }),
      ...Array.from({ length: DESKTOP_LOG_EXCERPT_MAX_EVENTS + 20 }, (_, i) =>
        JSON.stringify({
          event: "conversation.rejoin_retry",
          fields: { conversation_id: "mine", attempt: i },
        }),
      ),
    ];
    const out = sanitizeDesktopLogLines(rows.join("\n"), {
      conversationId: "mine",
    });
    const events = out.map((line) => JSON.parse(line).event);
    expect(events).toContain("server_health.offline");
    expect(out.length).toBeLessThanOrEqual(DESKTOP_LOG_EXCERPT_MAX_EVENTS);
  });

  it("caps scoped noise but keeps the newest ambient health edges", () => {
    const rows = Array.from(
      { length: DESKTOP_LOG_EXCERPT_MAX_EVENTS + 5 },
      (_, i) =>
        JSON.stringify({
          event: "server_health.probe_failed",
          fields: { attempt: i },
        }),
    );
    const out = sanitizeDesktopLogLines(rows.join("\n"));
    expect(out).toHaveLength(DESKTOP_LOG_EXCERPT_MAX_EVENTS);
    expect(JSON.parse(out[0] ?? "{}").attempt).toBe(5);
  });

  it("drops debug probe_failed from the clipboard excerpt", () => {
    const out = sanitizeDesktopLogLines(
      [
        JSON.stringify({
          level: "debug",
          event: "server_health.probe_failed",
          fields: { consecutive_failures: 1, status: "online" },
        }),
        JSON.stringify({
          level: "warn",
          event: "server_health.probe_failed",
          fields: { consecutive_failures: 3, status: "online" },
        }),
      ].join("\n"),
    );
    expect(out.map((line) => JSON.parse(line))).toEqual([
      {
        level: "warn",
        event: "server_health.probe_failed",
        consecutive_failures: 3,
        status: "online",
      },
    ]);
  });

  it("folds a follow_open storm into one line and still keeps server_health", () => {
    const storm = DESKTOP_LOG_EXCERPT_MAX_EVENTS + 20;
    const first = new Date(Date.UTC(2026, 7, 20, 0, 0, 0, 0)).toISOString();
    const last = new Date(
      Date.UTC(2026, 7, 20, 0, 0, 0, storm - 1),
    ).toISOString();
    const rows = [
      JSON.stringify({
        timestamp: "2026-08-20T00:00:00.000Z",
        event: "server_health.offline",
        fields: { source: "heartbeat" },
      }),
      ...Array.from({ length: storm }, (_, i) =>
        JSON.stringify({
          timestamp: new Date(Date.UTC(2026, 7, 20, 0, 0, 0, i)).toISOString(),
          level: "info",
          event: "conversation.follow_open",
          build: "dev",
          version: "0.9.6",
          fields: { conversation_id: "mine" },
        }),
      ),
    ];
    const out = sanitizeDesktopLogLines(rows.join("\n"), {
      conversationId: "mine",
    });
    const parsed = out.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(parsed.map((row) => row.event)).toEqual([
      "server_health.offline",
      "conversation.follow_open",
    ]);
    expect(parsed[1]).toMatchObject({
      event: "conversation.follow_open",
      conversation_id: "mine",
      count: storm,
      first,
      last,
    });
    expect(parsed[1]).not.toHaveProperty("timestamp");
  });

  it("does not fold rows that differ only by reason", () => {
    const out = sanitizeDesktopLogLines(
      [
        JSON.stringify({
          event: "conversation.follow_closed",
          fields: { conversation_id: "mine", reason: "window_closed" },
        }),
        JSON.stringify({
          event: "conversation.follow_closed",
          fields: {
            conversation_id: "mine",
            reason: "local_stream_handoff",
          },
        }),
      ].join("\n"),
      { conversationId: "mine" },
    );
    expect(out.map((line) => JSON.parse(line).reason)).toEqual([
      "window_closed",
      "local_stream_handoff",
    ]);
  });

  it("rolls up a handoff cycle that alternates closed / open", () => {
    const cycles = 18;
    const rows: string[] = [];
    for (let i = 0; i < cycles; i++) {
      const timestamp = new Date(
        Date.UTC(2026, 7, 20, 10, 43, i),
      ).toISOString();
      rows.push(
        JSON.stringify({
          timestamp,
          level: "info",
          event: "conversation.follow_closed",
          build: "dev",
          version: "0.9.6",
          fields: { conversation_id: "mine", reason: "local_stream_handoff" },
        }),
        JSON.stringify({
          timestamp,
          level: "info",
          event: "conversation.follow_open",
          build: "dev",
          version: "0.9.6",
          fields: { conversation_id: "mine" },
        }),
      );
    }
    rows.push(
      JSON.stringify({
        timestamp: "2026-08-20T11:18:43.852Z",
        level: "warn",
        event: "sse.event_dropped",
        build: "dev",
        version: "0.9.6",
        fields: {
          conversation_id: "mine",
          reason: "turn_phase_gate",
          event_type: "content_delta",
          turn_phase: "stopping",
        },
      }),
    );

    const out = sanitizeDesktopLogLines(rows.join("\n"), {
      conversationId: "mine",
    });
    const parsed = out.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      event: "conversation.follow_closed",
      reason: "local_stream_handoff",
      count: cycles,
    });
    expect(parsed[1]).toMatchObject({
      event: "conversation.follow_open",
      count: cycles,
    });
    expect(parsed[2]).toMatchObject({
      event: "sse.event_dropped",
      level: "warn",
      reason: "turn_phase_gate",
      turn_phase: "stopping",
    });
  });
});

describe("foldDesktopLogRecords", () => {
  it("rolls non-adjacent duplicates up into their first occurrence", () => {
    const out = foldDesktopLogRecords([
      {
        timestamp: "t0",
        event: "conversation.follow_open",
        conversation_id: "mine",
      },
      {
        timestamp: "t1",
        event: "conversation.follow_closed",
        conversation_id: "mine",
        reason: "local_stream_handoff",
      },
      {
        timestamp: "t2",
        event: "conversation.follow_open",
        conversation_id: "mine",
      },
    ]);
    expect(out).toEqual([
      {
        event: "conversation.follow_open",
        conversation_id: "mine",
        count: 2,
        first: "t0",
        last: "t2",
      },
      {
        timestamp: "t1",
        event: "conversation.follow_closed",
        conversation_id: "mine",
        reason: "local_stream_handoff",
      },
    ]);
  });

  it("never rolls up warn / error anchors", () => {
    const rows: SanitizedDesktopLogRecord[] = [
      { timestamp: "t0", level: "warn", event: "sse.event_dropped" },
      { timestamp: "t1", level: "warn", event: "sse.event_dropped" },
    ];
    expect(foldDesktopLogRecords(rows)).toEqual(rows);
  });
});

describe("hoistDesktopLogEnvelope", () => {
  it("marks ambient rows so a hoisted conversation_id cannot claim them", () => {
    const { header, records } = hoistDesktopLogEnvelope([
      {
        timestamp: "t0",
        event: "conversation.follow_open",
        conversation_id: "c1",
      },
      { timestamp: "t1", event: "server_health.offline", source: "heartbeat" },
    ]);
    expect(header.conversation_id).toBe("c1");
    expect(records).toEqual([
      { timestamp: "t0", event: "conversation.follow_open" },
      {
        timestamp: "t1",
        event: "server_health.offline",
        source: "heartbeat",
        scope: "app",
      },
    ]);
  });

  it("leaves rows unmarked when there is no conversation to hoist", () => {
    const { header, records } = hoistDesktopLogEnvelope([
      { timestamp: "t0", event: "server_health.offline" },
    ]);
    expect(header.conversation_id).toBeUndefined();
    expect(records).toEqual([
      { timestamp: "t0", event: "server_health.offline" },
    ]);
  });

  it("lifts shared envelope fields and keeps warn level on the line", () => {
    const { header, records } = hoistDesktopLogEnvelope([
      {
        timestamp: "t0",
        level: "info",
        event: "conversation.follow_open",
        build: "dev",
        version: "0.9.6",
        conversation_id: "c1",
      },
      {
        timestamp: "t1",
        level: "warn",
        event: "sse.event_dropped",
        build: "dev",
        version: "0.9.6",
        conversation_id: "c1",
        event_type: "content_delta",
        turn_phase: "stopping",
        reason: "turn_phase_gate",
      },
    ]);
    expect(header).toEqual({
      build: "dev",
      version: "0.9.6",
      conversation_id: "c1",
      level: "info",
    });
    expect(records).toEqual([
      { timestamp: "t0", event: "conversation.follow_open" },
      {
        timestamp: "t1",
        level: "warn",
        event: "sse.event_dropped",
        event_type: "content_delta",
        turn_phase: "stopping",
        reason: "turn_phase_gate",
      },
    ]);
  });
});

describe("compactDesktopLogRecordsForPack", () => {
  it("collapses unique-fingerprint slice/hydrate/follow info into a census", () => {
    const { routine, records } = compactDesktopLogRecordsForPack([
      { event: "conversation.slice_diag", action: "open_decide" },
      { event: "conversation.slice_diag", action: "open_decide" },
      {
        event: "conversation.slice_diag",
        action: "message_end_slice_kept",
        finish_reason: "cancelled",
      },
      { event: "conversation.hydrate", branch: "cloud" },
      { event: "conversation.hydrate", branch: "local" },
      { event: "conversation.follow_open", count: 4, first: "t0", last: "t1" },
      {
        event: "conversation.follow_closed",
        reason: "switched_away",
      },
      {
        event: "conversation.follow_muted",
        reason: "local_stream_handoff",
      },
      {
        timestamp: "t2",
        level: "warn",
        event: "sse.event_dropped",
        reason: "turn_phase_gate",
      },
      {
        event: "turn.stream_path",
        via: "sidecar",
        reason: "probe_ok",
      },
    ]);
    expect(formatDesktopLogRoutineLine(routine)).toBe(
      "routine: slice_diag open_decide×2, message_end_slice_kept(cancelled); hydrate cloud, local; follow open×4, closed(switched_away)",
    );
    expect(records).toEqual([
      {
        event: "conversation.follow_muted",
        reason: "local_stream_handoff",
      },
      {
        timestamp: "t2",
        level: "warn",
        event: "sse.event_dropped",
        reason: "turn_phase_gate",
      },
      {
        event: "turn.stream_path",
        via: "sidecar",
        reason: "probe_ok",
      },
    ]);
  });

  it("keeps slice_diag warn rows as JSON", () => {
    const { routine, records } = compactDesktopLogRecordsForPack([
      {
        level: "warn",
        event: "conversation.slice_diag",
        action: "release_drop",
      },
    ]);
    expect(routine).toEqual([]);
    expect(records).toHaveLength(1);
    expect(records[0]?.action).toBe("release_drop");
  });
});
