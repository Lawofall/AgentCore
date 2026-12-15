// @vitest-environment jsdom
/**
 * 服务商操作与空模型目录共用设置 · 模型与服务商。
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useLlmProviders", () => ({ useLlmProviders: vi.fn() }));
vi.mock("@/hooks/useModels", () => ({ useModels: vi.fn() }));
vi.mock("@/services/llmProviders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/llmProviders")>()),
  createLlmProvider: vi.fn(),
  deleteLlmProvider: vi.fn(() => Promise.resolve({ status: "ok" })),
  testLlmProvider: vi.fn(),
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { useLlmProviders } from "@/hooks/useLlmProviders";
import { useModels } from "@/hooks/useModels";
import { ApiError } from "@/services/api";
import {
  type LlmProvidersResponse,
  createLlmProvider,
  deleteLlmProvider,
  testLlmProvider,
} from "@/services/llmProviders";
import { ModelsSettings } from "../ModelsSettings";

const useLlmProvidersMock = vi.mocked(useLlmProviders);

function providersResponse(
  over: Partial<LlmProvidersResponse> = {},
): LlmProvidersResponse {
  return {
    providers: [
      {
        id: "p1",
        label: "DeepSeek",
        base_url: "https://api.deepseek.com/v1",
        vendor_id: "deepseek",
        status: "active",
        masked_key: "••••abcd",
        supports_tools: true,
      },
      {
        id: "p2",
        label: "OpenAI",
        base_url: "https://api.openai.com/v1",
        vendor_id: "openai",
        status: "unchecked",
        masked_key: "••••wxyz",
      },
    ],
    default_assembly_id: "sys-52",
    platform_available: false,
    platform_model: null,
    ...over,
  };
}

function mockProviders(data: LlmProvidersResponse | undefined): void {
  useLlmProvidersMock.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useLlmProviders>);
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <ModelsSettings />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

async function selectAction(label: string, action: string) {
  const trigger = screen.getByRole("button", { name: `管理服务商 ${label}` });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

beforeEach(() => {
  vi.mocked(useModels).mockReturnValue({
    data: { models: [], hidden_refs: [], enabled_refs: [] },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useModels>);
  vi.mocked(testLlmProvider).mockReset();
  vi.mocked(deleteLlmProvider).mockClear();
});

afterEach(cleanup);

describe("ProviderControls", () => {
  it("keeps empty catalogs editable and only reveals the fingerprint on edit", async () => {
    mockProviders(providersResponse());
    renderPage();
    expect(screen.getByText("DeepSeek")).toBeTruthy();
    expect(screen.getByText("OpenAI")).toBeTruthy();
    expect(screen.getByText(/api\.deepseek\.com/)).toBeTruthy();
    expect(screen.queryByText(/••••abcd/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "手动添加模型" })).toHaveLength(2);
    expect(screen.queryByText(/测试用模型/)).toBeNull();
    expect(screen.queryByText(/默认模型/)).toBeNull();
    expect(screen.getByRole("button", { name: "添加服务商" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "模型组合" })).toBeNull();
    await selectAction("DeepSeek", "编辑服务商");
    const editor = await screen.findByRole("dialog", { name: "编辑服务商" });
    expect(within(editor).getByText(/••••abcd/)).toBeTruthy();
    expect(within(editor).getByRole("button", { name: "保存并测试" })).toBeTruthy();
  });

  it("shows host and path so a missing /v1 is visible", () => {
    mockProviders(
      providersResponse({
        providers: [
          {
            id: "p-relay",
            label: "中转",
            base_url: "https://omyai.vip/v1",
            vendor_id: "custom",
            status: "error",
            masked_key: "••••KRPf",
          },
        ],
      }),
    );
    renderPage();
    expect(screen.getByText(/omyai\.vip\/v1/)).toBeTruthy();
  });

  it("does not advertise the page job in a header lede", () => {
    mockProviders(
      providersResponse({
        platform_available: true,
        platform_model: "deepseek-v4-flash",
      }),
    );
    renderPage();
    expect(screen.getByRole("heading", { name: "模型与服务商" })).toBeTruthy();
    expect(screen.queryByText(/接入自己的 OpenAI 兼容端点/)).toBeNull();
    expect(screen.queryByText(/不接入也可用平台额度/)).toBeNull();
    expect(screen.queryByText("无需配置")).toBeNull();
    expect(screen.queryByText(/未接入自己的模型时/)).toBeNull();
    expect(screen.queryByText(/平台模型 deepseek-v4-flash/)).toBeNull();
  });

  it("when platform is off and no providers, empty state offers add", () => {
    mockProviders(
      providersResponse({
        providers: [],
        platform_available: false,
      }),
    );
    renderPage();
    expect(screen.getByText(/还没有模型/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加服务商" })).toBeTruthy();
    expect(screen.queryByText(/已加密保存/)).toBeNull();
    expect(screen.queryByText(/需自行接入服务商后才能对话/)).toBeNull();
    expect(screen.queryByText(/不接入也可用平台额度/)).toBeNull();
    expect(screen.queryByText(/联系管理员/)).toBeNull();
  });

  it("closes the editor and tests the new provider on save", async () => {
    const provider = providersResponse().providers[0];
    mockProviders(providersResponse({ providers: [] }));
    vi.mocked(createLlmProvider).mockResolvedValue({ ...provider, status: "unchecked" });
    vi.mocked(testLlmProvider).mockResolvedValue(provider);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "添加服务商" }));
    const editor = await screen.findByRole("dialog", { name: "添加服务商" });
    fireEvent.change(within(editor).getByPlaceholderText("sk-..."), {
      target: { value: "example-key" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "保存并测试" }));
    await waitFor(() => expect(testLlmProvider).toHaveBeenCalledWith("p1"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers retry and edit for a failed connection even without a catalog", async () => {
    mockProviders(providersResponse());
    vi.mocked(testLlmProvider).mockResolvedValue({
      ...providersResponse().providers[1],
      status: "error",
      message: "密钥无效",
    });
    renderPage();
    await selectAction("OpenAI", "测试连接");
    expect(await screen.findByText("密钥无效")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "编辑连接" })).toBeTruthy();
  });

  it("confirms in an in-product dialog, then deletes a provider", async () => {
    mockProviders(providersResponse());
    renderPage();
    await selectAction("OpenAI", "删除服务商");

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/删除服务商「OpenAI」？/)).toBeTruthy();
    // 还剩一个服务商兜底 → 软文案，不该吓唬用户说会断供。
    expect(within(dialog).getByText(/不会中断对话/)).toBeTruthy();
    expect(vi.mocked(deleteLlmProvider)).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(vi.mocked(deleteLlmProvider)).toHaveBeenCalledWith("p2"),
    );
  });

  it("cancelling the confirm dialog leaves the provider alone", async () => {
    mockProviders(providersResponse());
    renderPage();
    await selectAction("OpenAI", "删除服务商");

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(vi.mocked(deleteLlmProvider)).not.toHaveBeenCalled();
  });

  it("warns that deleting the last provider cuts off conversations", async () => {
    mockProviders(
      providersResponse({
        providers: [providersResponse().providers[0]],
        platform_available: false,
      }),
    );
    renderPage();
    await selectAction("DeepSeek", "删除服务商");

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/这是唯一的服务商/)).toBeTruthy();
  });

  it("surfaces ADMIN_PRODUCT_FORBIDDEN instead of a generic load failure", () => {
    useLlmProvidersMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ApiError(
        403,
        JSON.stringify({
          error: {
            code: "ADMIN_PRODUCT_FORBIDDEN",
            message: "管理员账号请使用管理后台登录",
          },
        }),
      ),
    } as unknown as ReturnType<typeof useLlmProviders>);
    renderPage();
    expect(
      screen.getByText("此账号为管理员账号，请使用管理后台登录"),
    ).toBeTruthy();
    expect(screen.queryByText("加载失败，请重试")).toBeNull();
  });

  it("maps 404 load failure to client version-mismatch copy", () => {
    useLlmProvidersMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ApiError(404, "{}"),
    } as unknown as ReturnType<typeof useLlmProviders>);
    renderPage();
    expect(
      screen.getByText("当前客户端版本过旧，请到设置 · 关于检查更新"),
    ).toBeTruthy();
    expect(screen.queryByText("加载失败，请重试")).toBeNull();
  });
});
