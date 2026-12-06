import { expect, test } from "@playwright/test";
import { ensureAuthed, openWebapp } from "../helpers/app";
import { HYDRATE_FAIL_CONV_ID } from "../mock/rest";

/**
 * 防回归：诚实壳层 hydrate 失败态 + 可重试，禁止静默空白。
 *
 * 断流重连横幅「重连」：mock 无法稳定模拟 live rejoin 掉线，单测已钉
 * RetryBanner；此处跳过（缺口见报告）。
 */
test.describe("防回归：hydrate 失败", () => {
  test("对话 hydrate 失败：失败态 + 可重试，禁止静默空白", async ({
    page,
  }) => {
    await openWebapp(page);
    await ensureAuthed(page);

    await page.goto(
      `/index.webapp.html#/conversations/${HYDRATE_FAIL_CONV_ID}`,
      { waitUntil: "domcontentloaded" },
    );

    await expect(page.getByRole("alert")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("对话加载失败")).toBeVisible();
    const retry = page.getByRole("button", { name: "重试" });
    await expect(retry).toBeVisible();

    // Retry re-enters loading then lands on the same honest error (fixture always 500).
    await retry.click();
    await expect(page.getByText("对话加载失败")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("button", { name: "重试" })).toBeVisible();

    // Honest shell covers the pane (z-30); must not read as a blank sendable draft.
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByText("正在加载对话…")).toHaveCount(0);
  });

});
