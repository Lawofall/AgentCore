// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/api", () => ({
  BASE_URL: "http://test",
  api: { get: vi.fn(), post: vi.fn() },
}));

// 只替真会出网/落盘的原语；wire→前端形状的纯映射保持真实（本文件正要断言它们的口径）。
vi.mock("@/services/workspaceHttp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/workspaceHttp")>()),
  authedFetch: vi.fn(),
  saveBlob: vi.fn(),
}));

import { api } from "@/services/api";
import { authedFetch, saveBlob } from "@/services/workspaceHttp";
import {
  openCloudWorkspaceInBrowser,
  wsDownloadArchive,
  wsListTrash,
  wsRestoreTrash,
} from "@/services/workspaces";

const apiGet = vi.mocked(api.get);
const apiPost = vi.mocked(api.post);
const fetchMock = vi.mocked(authedFetch);
const saveMock = vi.mocked(saveBlob);

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  fetchMock.mockReset();
  saveMock.mockReset();
});

describe("ws-id 版归档 / 软删区 / 浏览器预览", () => {
  it("浏览器预览直出实时 archive，不写快照", async () => {
    fetchMock.mockResolvedValue({
      blob: async () => new Blob([new Uint8Array([1, 2])]),
    } as unknown as Response);
    const previewArchive = vi.fn(async () => ({ ok: true as const }));
    window.fsApi = { previewArchive } as unknown as typeof window.fsApi;

    await openCloudWorkspaceInBrowser("folder:f1", "index.html");

    expect(apiPost).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/v1/workspaces/folder%3Af1/archive",
    );
    expect(previewArchive).toHaveBeenCalledWith(
      expect.any(String),
      "index.html",
    );
    // @ts-expect-error cleanup stub
    window.fsApi = undefined;
  });

  it("文件树下载文件夹走 archive，不是 snapshots", async () => {
    fetchMock.mockResolvedValue({
      blob: async () => new Blob([new Uint8Array([1, 2])]),
    } as unknown as Response);

    await wsDownloadArchive("folder:f1", "docs/out", "out.zip");

    expect(apiPost).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/v1/workspaces/folder%3Af1/archive/docs/out",
    );
    expect(saveMock.mock.calls[0][1]).toBe("out.zip");
  });

  it("列软删区：带出服务端的保留天数（文案要照实说）", async () => {
    apiGet.mockResolvedValue({
      data: [
        {
          entry_id: "t1",
          original_path: "报告/终稿.md",
          name: "终稿.md",
          is_dir: false,
          deleted_at: "2026-08-04T00:00:00Z",
        },
      ],
      total: 1,
      retention_days: 30,
    });

    const out = await wsListTrash("folder:f1");

    expect(apiGet).toHaveBeenCalledWith("/v1/workspaces/folder%3Af1/trash");
    expect(out.retentionDays).toBe(30);
    expect(out.entries).toEqual([
      {
        entryId: "t1",
        originalPath: "报告/终稿.md",
        name: "终稿.md",
        isDir: false,
        deletedAt: "2026-08-04T00:00:00Z",
      },
    ]);
  });

  it("还原一条软删条目", async () => {
    apiPost.mockResolvedValue({});

    await wsRestoreTrash("folder:f1", "t1");

    expect(apiPost).toHaveBeenCalledWith(
      "/v1/workspaces/folder%3Af1/trash/t1/restore",
    );
  });
});
