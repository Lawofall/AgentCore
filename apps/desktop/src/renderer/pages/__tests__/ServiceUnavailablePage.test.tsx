// @vitest-environment jsdom
import { ServiceUnavailablePage } from "@/pages/ServiceUnavailablePage";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/brand/BrandMark", () => ({
  BrandMark: () => <div data-testid="brand" />,
}));

afterEach(() => cleanup());

describe("ServiceUnavailablePage", () => {
  it("诊断即标题：一屏只说什么事、在做什么、能做什么", () => {
    const onRetry = vi.fn();
    render(<ServiceUnavailablePage reason="连不上服务" onRetry={onRetry} />);
    expect(screen.getByTestId("service-unavailable")).toBeTruthy();
    // 主句就是诊断；不再叠一行固定「服务暂时不可用」把它换个说法再说一遍。
    expect(screen.getByText("连不上服务")).toBeTruthy();
    expect(screen.queryByText("服务暂时不可用")).toBeNull();
    // 自动重试是进行中信号，不再是一句静态说明。
    expect(screen.getByText("正在自动重试")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("兜底诊断也只在主句出现一次", () => {
    render(
      <ServiceUnavailablePage reason="服务暂时不可用" onRetry={vi.fn()} />,
    );
    expect(screen.getAllByText("服务暂时不可用")).toHaveLength(1);
  });
});
