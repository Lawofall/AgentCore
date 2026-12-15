// @vitest-environment jsdom
/**
 * 信封投影跟这场走。没这场时只记草稿，不写账户。
 */

import { api } from "@/services/api";
import {
  __resetEnvelopeSwitchStoresForTests,
  draftEnvelopeBoard,
} from "@/services/envelopeSwitches";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/api", () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  notifyError: vi.fn(),
  notifySuccess: vi.fn(),
}));
vi.mock("@/lib/assemblyWrite", () => ({
  refreshAssembliesAfterWrite: vi.fn(async () => undefined),
}));

import { EnvelopeSwitchList } from "../EnvelopeSwitchList";

function renderSwitches(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

const get = vi.mocked(api.get);
const put = vi.mocked(api.put);

function board(omitted: string[]) {
  const off = new Set(omitted);
  return {
    omitted,
    switches: [
      {
        id: "runtime_date",
        label: "日期",
        summary: "信封里报当前日期。主管和队员读同一场。",
        off: off.has("runtime_date"),
      },
      {
        id: "execution",
        label: "执行",
        summary: "信封报云端还是本机、出站、原件能不能改。",
        off: off.has("execution"),
      },
    ],
  };
}

beforeEach(() => {
  __resetEnvelopeSwitchStoresForTests();
  get.mockReset();
  put.mockReset();
  get.mockResolvedValue(board([]));
  put.mockImplementation(async (_url: string, body: unknown) =>
    board((body as { omitted: string[] }).omitted),
  );
});

afterEach(cleanup);

describe("EnvelopeSwitchList", () => {
  it("草稿名册盖住每一行投影", () => {
    expect(draftEnvelopeBoard().switches.map((row) => row.id)).toEqual([
      "runtime_date",
      "execution",
      "boundary",
      "desk",
      "system",
      "git",
      "client",
      "mounts",
      "gaps",
      "sandbox",
      "interpreters",
    ]);
  });

  it("没这场时拨开关写下次新建会用的这份", async () => {
    renderSwitches(<EnvelopeSwitchList />);
    fireEvent.click(await screen.findByRole("switch", { name: "日期" }));
    await waitFor(() => {
      expect(put).toHaveBeenCalledWith("/v1/users/me/envelope-switches", {
        omitted: ["runtime_date"],
      });
    });
  });

  it("都开时全部关闭把当前行写入拒绝表", async () => {
    renderSwitches(<EnvelopeSwitchList showBulk />);
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "日期" })).toBeTruthy();
      expect(screen.getByRole("switch", { name: "执行" })).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "全部关闭" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "全部打开" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "全部关闭" }));
    await waitFor(() => {
      expect(put).toHaveBeenCalledWith("/v1/users/me/envelope-switches", {
        omitted: ["runtime_date", "execution"],
      });
    });
  });

  it("官方完整锁定时不拨、不出现全部开关", async () => {
    renderSwitches(
      <EnvelopeSwitchList showBulk locked heading="信封" />,
    );
    expect(await screen.findByRole("switch", { name: "日期" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "全部关闭" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "日期" }));
    expect(put).not.toHaveBeenCalled();
  });

  it("都关时只出全部打开", async () => {
    get.mockResolvedValue(board(["runtime_date", "execution"]));
    renderSwitches(<EnvelopeSwitchList showBulk />);
    expect(
      await screen.findByRole("button", { name: "全部打开" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "全部关闭" })).toBeNull();
  });

  it("不传 showBulk 时名单顶上没有总按钮", async () => {
    renderSwitches(<EnvelopeSwitchList />);
    await screen.findByRole("switch", { name: "日期" });
    expect(screen.queryByRole("button", { name: "全部关闭" })).toBeNull();
    expect(screen.queryByRole("button", { name: "全部打开" })).toBeNull();
  });
});
