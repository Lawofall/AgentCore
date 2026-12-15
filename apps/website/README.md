# NEXUS 官网

能自我组织的本地优先 AI 工作空间 **NEXUS** 的对外官网与桌面客户端下载站。

## 技术栈与视觉

- **Next.js（App Router）** + TypeScript，`output: "export"` 纯静态导出
- **Tailwind CSS v4**（OKLCH 语义 Token，与 `packages/design-tokens` 同源）
- 视觉风格：克制浅色编辑风 × 极简工作台（中英双语）
- 构建产物部署于 Cloudflare Pages，下载版本发现复用 `functions/api/desktop-release.mjs` 与 `scripts/fetch-release.mjs`

## 本地开发

```bash
cd apps/website
pnpm install
pnpm dev      # http://localhost:3000
```

本包在根 `pnpm-workspace.yaml` **之外**，请在目录内单独安装依赖。

## 构建与部署

```bash
pnpm build           # 刷新 download.generated.ts 并导出静态产物 → out/
pnpm deploy:pages    # 部署到 Cloudflare Pages（需 .env.deploy.local）
```

## 设计依据

文案与产品能力严格对齐 [`docs/spec/产品定位与术语.md`](../../docs/spec/产品定位与术语.md)、[`docs/spec/Agent调度与引擎.md`](../../docs/spec/Agent调度与引擎.md) 与 [`docs/spec/记忆上下文与工具.md`](../../docs/spec/记忆上下文与工具.md)。
