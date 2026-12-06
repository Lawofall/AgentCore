---
description: 前端跨端架构——产品页单树 + 壳自适应；能力黑名单减法；fold 只留桌面一套；必过 conformance。改普通组件内部不带。
globs:
  - "apps/desktop/src/renderer/lib/capabilities.ts"
  - "apps/desktop/src/renderer/main.tsx"
  - "apps/desktop/src/renderer/components/layout/**"
  - "apps/desktop/src/renderer/pages/**"
  - "apps/mobile/**"
alwaysApply: false
---

# 前端跨端架构（产品页单树 + 壳自适应）

桌面 + 窄屏 / Capacitor 是**同一产品**：窄屏 = 桌面 − 物理做不到的能力层。**实现策略 = 产品页走桌面 renderer 一棵树，壳随宽度变，能力按 `capabilities.ts` 减。** 权威蓝图 → [`前端技术与架构.md` §五 客户端架构（桌面 + 手机）](/docs/04-前端/前端技术与架构.md)；原生壳 / 商店余项 → [产品路线图摘要](/docs/01-产品/产品路线图摘要.md)（详细提案不在公开仓 / 维护者本地）。

## 结构

```
apps/desktop/   唯一产品页树（对话 / 文件 / IM / 设置 / 登录）+ AppShell 宽/窄
apps/mobile/    Capacitor 壳（webDir = desktop dist-web）；旧 SPA / fold 已清
packages/       protocol-conformance + protocol-fold-kit + contract-types + contract-rest-types + design-tokens + graph-layout
```

## 硬规则

1. **产品页不另写**——对话 / 文件 / IM / 设置 / 登录禁止在 `apps/mobile` 再做一套业务实现。窄屏改 `AppShell` + 页面响应式，不新建 ChatPage。查功能是否在窄屏 / 手机 = 搜 `apps/desktop/src/renderer`；`apps/mobile` 零命中 ≠ 缺席（那边没有业务页）。
2. **壳自适应、不是缩桌面**——宽屏侧栏 + 右坞；窄屏（<768px）☰ overlay 同一棵 `Sidebar`（不上工具箱）+ 右坞全屏 sheet。禁把侧栏和 ≥280px 坞原样挤进 390px。禁再养一套长期 `TabLayout` / 底栏 4-tab。
3. **能力减法**——禁 `if (platform === "mobile")` 开产品叉。本机盘 / sidecar / MCP / 热键走 `capabilities.ts`（与生产 web 同一套）。窄屏不上工具箱 / 手册。
4. **fold 一套**——生产 fold 只留桌面。改 fold 必过 `pnpm conformance`（见 `protocol-conformance.md`）。契约只走后端单一源。
5. **主题**——窄屏 / Capacitor 仅浅色；宽屏可暗色。

## 分步

产品改动只落桌面树。`pnpm conformance` 只跑桌面。浏览器窄屏走 `app.`；独立 `m.` 站已下线。

**否决**各端全新建一套业务页 → [前端技术 §五 客户端架构（桌面 + 手机）](/docs/04-前端/前端技术与架构.md)。
