// @vitest-environment jsdom
/**
 * In-stream Thinking… tail: `shouldShowThinkingTail` is the exported gate.
 * Live chrome (running tool, streaming reasoning/content, composing tool,
 * pending user gate) suppresses the tail.
 */
import {
  ProcessTimeline,
  shouldShowThinkingTail,
} from "@/components/chat/message-bubble/ProcessTimeline";
import type { ProcessStep } from "@/types/events";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/stores/disclosure", () => ({
  useStreamAwareDisclosure: () => [true, vi.fn()],
  usePersistentDisclosure: () => [false, vi.fn()],
}));

afterEach(cleanup);

const emptyCards = {
  checkpoints: [] as never[],
};

const toolDone: ProcessStep = {
  kind: "tool",
  id: "t1",
  tool_name: "web_search",
  arguments: {},
  result: null,
  status: "success",
};
const toolRunning: ProcessStep = { ...toolDone, status: "running" };
const toolError: ProcessStep = { ...toolDone, status: "error" };
const leftoverPlanReview = {
  kind: "plan_review",
  checkpoint_id: "pr1",
} as unknown as ProcessStep;

const live = {
  isStreaming: true,
  composingTool: false,
  pendingUserGate: false,
};

describe("shouldShowThinkingTail", () => {
  it("suppresses when not streaming, composing a tool, or a user gate is pending", () => {
    expect(
      shouldShowThinkingTail({ ...live, last: toolDone, isStreaming: false }),
    ).toBe(false);
    expect(
      shouldShowThinkingTail({ ...live, last: toolDone, composingTool: true }),
    ).toBe(false);
    expect(
      shouldShowThinkingTail({ ...live, last: toolDone, pendingUserGate: true }),
    ).toBe(false);
  });

  it("shows on a settled tail and hides when the stream ends or a gate waits", () => {
    expect(shouldShowThinkingTail({ ...live, last: leftoverPlanReview })).toBe(
      true,
    );
    expect(
      shouldShowThinkingTail({
        ...live,
        last: leftoverPlanReview,
        pendingUserGate: true,
      }),
    ).toBe(false);
    expect(
      shouldShowThinkingTail({
        ...live,
        last: leftoverPlanReview,
        isStreaming: false,
      }),
    ).toBe(false);
  });

  it("suppresses a running tool and streaming reasoning/content", () => {
    expect(shouldShowThinkingTail({ ...live, last: toolRunning })).toBe(false);
    expect(
      shouldShowThinkingTail({
        ...live,
        last: { kind: "reasoning", text: "想" },
      }),
    ).toBe(false);
    expect(
      shouldShowThinkingTail({
        ...live,
        last: { kind: "content", text: "答" },
      }),
    ).toBe(false);
  });

  it("shows after a settled tool, an empty tail, and other markers", () => {
    expect(shouldShowThinkingTail({ ...live, last: toolDone })).toBe(true);
    expect(shouldShowThinkingTail({ ...live, last: toolError })).toBe(true);
    expect(shouldShowThinkingTail({ ...live, last: undefined })).toBe(true);
    expect(shouldShowThinkingTail({ ...live, last: leftoverPlanReview })).toBe(
      true,
    );
  });
});

describe("ProcessTimeline · thinking tail", () => {
  it("paints Thinking… after a settled tool when no step is live", () => {
    render(
      <ProcessTimeline
        process={[toolDone]}
        isStreaming
        citations={[]}
        composingTool={null}
        fallbackContent=""
        conversationId="c1"
        {...emptyCards}
      />,
    );
    expect(screen.getByText("Thinking…")).toBeTruthy();
    expect(document.querySelector("[data-live-flow]")).not.toBeNull();
  });

  it("pins Thought body to the column so a long + chain cannot blow the pane", () => {
    const { container } = render(
      <ProcessTimeline
        process={[
          {
            kind: "reasoning",
            text: `支出总额：${"1000+500+50+".repeat(30)}`,
          },
        ]}
        isStreaming
        citations={[]}
        composingTool={null}
        fallbackContent=""
        conversationId="c1"
        {...emptyCards}
      />,
    );
    const thought = container.querySelector(".process-thought");
    expect(thought?.className).toContain("min-w-0");
    expect(thought?.className).toContain("max-w-full");
    const md = thought?.querySelector(".markdown-body");
    expect(md?.className).toContain("[overflow-wrap:anywhere]");
  });
});
