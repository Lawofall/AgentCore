// @vitest-environment jsdom
import { PreviewPage } from "@/pages/PreviewPage";
import type { PreviewFixture } from "@/preview/fixtures";
import type { ProjectedTurn } from "@agentcore/protocol-conformance";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/preview/fixtures", () => ({
  PREVIEW_FIXTURES: [],
}));

afterEach(() => {
  cleanup();
});

function projected(partial: Partial<ProjectedTurn>): ProjectedTurn {
  return {
    status: "completed",
    finishReason: "end_turn",
    outcome: "ok",
    error: null,
    content: "",
    reasoning: "",
    captainContext: [],
    process: [],
    citations: [],
    evidenceLedger: [],
    citedIds: [],
    interactions: [],
    cost: null,
    turnWarning: null,
    autoFolder: null,
    userInterjections: [],
    ...partial,
  };
}

const FIXTURES: PreviewFixture[] = [
  {
    name: "plain_ok",
    description: "纯文本终态",
    projected: projected({ content: "你好管理员" }),
  },
  {
    name: "paused_gate",
    description: "闸卡暂停",
    projected: projected({
      status: "paused",
      finishReason: null,
      outcome: null,
      content: "需要批准",
      interactions: [
        {
          kind: "approval",
          id: "ap1",
          status: "pending",
          toolCallId: "tc1",
          toolName: "bash",
          arguments: {},
        },
      ],
    }),
  },
];

function renderPreview(path = "/preview") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/preview"
          element={<PreviewPage fixtures={FIXTURES} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("PreviewPage", () => {
  it("renders the selected vector's golden projected", () => {
    renderPreview("/preview?s=plain_ok");
    expect(screen.getByLabelText("场景")).toBeTruthy();
    expect(screen.getByText("纯文本终态")).toBeTruthy();
    expect(screen.getAllByText("你好管理员").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("对话终态")).toBeTruthy();
  });

  it("switches scenarios from the picker", () => {
    renderPreview("/preview?s=plain_ok");
    fireEvent.change(screen.getByLabelText("场景"), {
      target: { value: "paused_gate" },
    });
    expect(screen.getByText("闸卡暂停")).toBeTruthy();
    expect(screen.getAllByText("需要批准").length).toBeGreaterThan(0);
    expect(screen.getByText("审批")).toBeTruthy();
    expect(screen.getByText("pending")).toBeTruthy();
  });

});
