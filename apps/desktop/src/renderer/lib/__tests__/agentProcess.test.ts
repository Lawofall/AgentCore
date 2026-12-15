import type { AgentMessage, AgentToolStep } from "@/services/agents";
import { describe, expect, it } from "vitest";
import { messageProcess, toolProcessStep, toolWireName } from "../agentProcess";

function step(over: Partial<AgentToolStep> = {}): AgentToolStep {
  return {
    id: "call_1",
    name: "read_file",
    args: { path: "src/a.tsx" },
    result: "1: import x",
    ok: true,
    duration_ms: 120,
    ...over,
  };
}

function message(over: Partial<AgentMessage> = {}): AgentMessage {
  return {
    id: "msg_1",
    role: "assistant",
    content: "",
    reasoning: "",
    tool_steps: [],
    attachments: [],
    status: "done",
    created_at: "2026-12-15T00:00:00Z",
    ...over,
  } as AgentMessage;
}

describe("toolWireName", () => {
  it("folds new builtin names onto the process-row roots", () => {
    expect(toolWireName("read_file")).toBe("read");
    expect(toolWireName("write_file")).toBe("write");
    expect(toolWireName("edit_file")).toBe("edit");
    expect(toolWireName("list_dir")).toBe("file_list");
    expect(toolWireName("grep_search")).toBe("grep");
    expect(toolWireName("run_command")).toBe("run");
  });

  it("leaves unknown names (web / agent / mcp) untouched", () => {
    expect(toolWireName("web_search")).toBe("web_search");
    expect(toolWireName("create_agent")).toBe("create_agent");
    expect(toolWireName("mcp__notion__search")).toBe("mcp__notion__search");
  });
});

describe("toolProcessStep", () => {
  it("maps running / failed / done onto the timeline status", () => {
    expect(toolProcessStep(step({ running: true })).status).toBe("running");
    expect(toolProcessStep(step({ ok: false })).status).toBe("error");
    expect(toolProcessStep(step({ ok: true })).status).toBe("success");
  });

  it("carries args, result and display verbatim", () => {
    const converted = toolProcessStep(
      step({ display: { query: "q", results: [] } }),
    );
    expect(converted).toMatchObject({
      kind: "tool",
      id: "call_1",
      tool_name: "read",
      arguments: { path: "src/a.tsx" },
      result: "1: import x",
      display: { query: "q", results: [] },
    });
  });

  it("keeps result null when the step has no output yet", () => {
    expect(toolProcessStep(step({ result: undefined })).result).toBeNull();
  });
});

describe("messageProcess", () => {
  it("puts reasoning before the tool calls and drops empty reasoning", () => {
    const withReasoning = messageProcess(
      message({ reasoning: " 先看看文件 ", tool_steps: [step()] }),
    );
    expect(withReasoning.map((s) => s.kind)).toEqual(["reasoning", "tool"]);
    const without = messageProcess(message({ reasoning: "   ", tool_steps: [] }));
    expect(without).toEqual([]);
  });

  it("never emits content steps — the answer is rendered as fallback", () => {
    const process = messageProcess(
      message({ content: "答案正文", tool_steps: [step()] }),
    );
    expect(process.some((s) => s.kind === "content")).toBe(false);
  });
});