import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "vitest-image-url",
      enforce: "pre",
      load(id) {
        const path = id.split("?")[0] ?? id;
        if (/\.(jpe?g|png)$/i.test(path)) {
          return `export default ${JSON.stringify(path)}`;
        }
      },
    },
  ],
  test: {
    globals: true,
    environment: "node",
    // 600+ 个文件并行跑时，单个用例的耗时主要在**首次 import 整条模块图**（store / 服务
    // 互相引用，冷启动 2–5s 是常态），而不是断言本身。5s 默认值会把「机器忙」读成
    // 「行为坏了」，故整体放宽；真挂死的用例仍会被 30s 拦下。
    testTimeout: 30_000,
    // Playwright 套件（pnpm e2e 专属 runner）；vitest 误收集会直接报错。
    exclude: ["**/node_modules/**", "e2e/**"],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src/renderer"),
      "@shared": resolve(__dirname, "src/shared"),
      "@byok-presets": resolve(
        __dirname,
        "../server/agentcore/llm/byok_provider_presets.json",
      ),
    },
  },
});
