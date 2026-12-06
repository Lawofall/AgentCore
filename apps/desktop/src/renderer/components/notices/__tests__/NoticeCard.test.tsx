// @vitest-environment jsdom
import { NoticeCard } from "@/components/notices/NoticeCard";
import type { ActiveNotice } from "@/services/notices";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

const base: ActiveNotice = {
  id: "n-1",
  title: "服务公告",
  body: "短告知",
  severity: "normal",
  surface: "inbox",
  dismiss_policy: "once",
  card_template: "service",
  summary: null,
  cover_url: null,
  cta_label: null,
  cta_url: null,
  published_at: "2026-12-01T10:00:00Z",
  dismissed: false,
};

function renderCard(notice: ActiveNotice) {
  return render(
    <MemoryRouter>
      <NoticeCard notice={notice} />
    </MemoryRouter>,
  );
}

describe("NoticeCard", () => {
  it("renders a service notice with its body", () => {
    renderCard(base);
    expect(screen.getByText("服务公告")).toBeTruthy();
    expect(screen.getByText("短告知")).toBeTruthy();
    expect(screen.getByText("一般")).toBeTruthy();
  });

  it("offers 完整说明 only when the body exceeds the detail threshold", () => {
    renderCard(base);
    expect(screen.queryByRole("button", { name: "完整说明" })).toBeNull();

    renderCard({ ...base, id: "n-2", body: "长".repeat(300) });
    expect(screen.getByRole("button", { name: "完整说明" })).toBeTruthy();
  });

  it("renders an article notice with cover + summary + 阅读全文", () => {
    renderCard({
      ...base,
      id: "n-3",
      card_template: "article",
      summary: "卡面摘要",
      cover_url: "https://cdn.example.com/a.jpg",
    });
    expect(screen.getByText("卡面摘要")).toBeTruthy();
    expect(screen.getByRole("button", { name: "阅读全文" })).toBeTruthy();
  });
});
