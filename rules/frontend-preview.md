---
description: 想离线查看某个 AI 态（辩论/派单/升级/审批/工具/引用…）、或要对不准的渲染跑截图冒烟时读——#/preview 离线回放 conformance 向量、帧滑块、pnpm dev:web、pnpm shoot 无头截图（非改完默认）、shoot:graph（协作图六种探针）、CI 渲染冒烟。默认验证仍是点名 vitest。别靠跑真实 AI 看前端效果。
alwaysApply: false
---

# 前端离线预览与渲染冒烟

桌面渲染层几乎就是个普通 Vite + React 网页：把仓库里那批 **conformance 向量**（`pnpm conformance` 同一份）经**真实** `dispatchSSEEvent` 回放进**真实**组件，即可离线复现每种 AI 态——零后端、零 LLM、零 token、永不 drift。**改完前端别再去跑真实 AI 看效果。**

> 本页是离线预览与渲染冒烟**配方**，不是改完默认回路。同一处界面要在真实窗口里拨几套已写好的改法 → `ui-schemes.md`。

## 三个入口

| 谁 | 怎么进 |
|---|---|
| 人·应用内 | 命令面板（`Ctrl/Cmd+K`）搜「前端预览」→ `#/preview`；深链单场景 `#/preview?s=<场景名>`；工具栏帧滑块拖动看流式中间态（深链 `?k=<n>`） |
| 人·纯浏览器 | `pnpm -C apps/desktop dev:web` → 开 `http://localhost:5199/index.web.html#/preview` |
| AI·渲染冒烟（需要看画面时） | `pnpm -C apps/desktop shoot [场景名过滤]` → 逐场景出图到 `shoot-out/<name>.png`，`SHOOT_FRAMES=N` 连中间帧。同族独立预览：首启体验 `#/preview/onboarding` + `shoot:onboarding`（草稿空态 + composer 生成中插话态，平台代付无接入门；非 conformance 向量、纯 UI 场景）；产品手册 `shoot:manual`（四章代表场景，含机制真图与辩论室/拍板卡嵌入预览；改手册内容源 `pages/toolbox/manual/content/` 或手册渲染器时才跑） |
| AI·协作图视口探针 | `pnpm -C apps/desktop shoot:graph probe <场景名> [输出前缀]` → 对聊天内联 / 全屏两入口量 emptyTopRatio · fullyInside · 裁切数并出截图/JSON 到 `shoot-out-graph-probe/`；**改图宿主/布局/fit/视口后必跑**（辩论场景 `multi_agent_debate`、`multi_agent_debate_multibeat`） |
| AI·协作图掉帧探针 | 离线：`shoot:graph perf`（`#/preview`，≤9 节点、不触发 ELK）。**真实掉帧**用 `shoot:graph live`：先 `electron-vite dev --remoteDebuggingPort=9222`，再 CDP 连运行中应用；报告 `shoot-out-graph-perf/live-*.json`（实测刷新率；遮挡 1Hz 限流秒剔除）。**长任务里跑了什么**用 `shoot:graph trace`（同 CDP；Chrome trace 拆 Layout/Style/Paint/GC/JS 并点名函数；相位表证伪「不动也卡」；不依赖 `__graphPerf`，可测生产构建）→ `trace-*.json`。不入 CI |

## 纪律

- **改完默认不是截图。** 桌面组件/样式/布局 → 点名 vitest（→ `verify-scope.md`）。点击链路（发消息 / 审批卡 / ask_user resume / 协作图入口 / AuthGate·会话切换）→ `pnpm -C apps/desktop e2e`（mock 后端 + webapp 壳；失败留 `e2e-results/`）。禁止默认 `pnpm shoot` 再读 PNG；禁止靠跑真实 AI / 活后端看效果。
- **需要看画面时才 shoot**：对不准渲染、改手册内容源 `pages/toolbox/manual/content/` 或手册渲染器、改协作图宿主/布局/fit/视口（后者另跑 `shoot:graph probe`）。`pnpm -C apps/desktop shoot <场景名过滤>` → `shoot-out/*.png`。无过滤全量约 4 min（4 worker），只在发布门禁（→ `verify-scope.md`）。
- **`pnpm shoot` 是渲染冒烟门禁**（`ci.yml` frontend job **在跑**；Lint 早失败则后续 skipped）：任一场景渲染崩（未捕获报错 / `#/preview` 挂不上）即红。**发布前本地必跑**全量 `pnpm shoot` / `release:gate`。
- **滚动条占位类 bug（内容被切一截 / 行「上浮」留白）测不出**：`pnpm shoot` 与任何 headless Chromium 用 overlay 滚动条、不占位，必假绿。症状对得上就改用 `chromium.launch({ headless: false })`（或真实 Electron）复现——全局 `globals.css` 给每个滚动容器留 10px 槽，固定高的 chrome 行（tab 条）会被切。
- 新 AI 态补向量：后端 `conformance/vectors/` 加场景 → `cd apps/server && uv run python -m agentcore.conformance.export` 重导 fixture → `#/preview` 与 `pnpm conformance` 同步刷新。`#/preview` 目录只收现行可达产品态；fixture 标 `preview: false`（`PREVIEW_SKIP`）的仍进 harness，不进目录 / `pnpm shoot`。历史标本不占目录、也不留向量。**改 UI 时别忘了向量的 `description` 也是文本**：曾出现 `multi_agent_coordination_wait` 的 description 还在描述早已删掉的 StatusStrip 分支，测试才是准的那一侧。
- **「否决手写 mock 态」只管 `#/preview` 回放面，别推广到组件单测。** `components/chat/__tests__/StatusStrip.*` 那批手搓 `ExecutionPlan` + `RunFrame` 的用例是**已定案例外**，**禁止**改成 `loadFixtures` 回放：约半数断言是负向 chrome（「条上不准出现 X」），向量不编码这类事实，改回放后断言照样手写；而 payload 形状已由 TS 类型守住，换来的只是把组件单测耦到数百行向量上、失败定位变差。既有回放先例（`debatePreviewMount.fixture.test.ts` 等）针对的是「整回合 fold 后的呈现」，不是状态条的负向断言。

完整机制 / 浏览器打桩 / AuthGate 离线旁路 / 被否决方案（Storybook、手写 mock 态）→ [`前端技术与架构.md` §十 SSE 与协议一致性](/docs/04-前端/前端技术与架构.md)。
