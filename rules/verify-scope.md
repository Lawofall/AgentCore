---
description: 改完代码要跑验证、或排查接缝/漂移时读——三档验证阶梯、release:gate 分段续跑、接缝判 gap 前先 grep docs。跑 release:gate / 全量 pytest / 全量 vitest / pnpm shoot 前必读。
alwaysApply: false
---

# 验证范围与窄化配方

**全量很贵（本机实测）**：一次干净 `pnpm release:gate` **15–25 min**，其中桌面 `shoot` 约 **4 min**（默认 4 个 Chromium worker；`SHOOT_WORKERS=1` 串行约 13 min。数百张图；张数 = turn 向量数 × 帧切数，随向量增长，**别写死具体张数**；CI `frontend-shoot` 同 `SHOOT_FRAMES=3` + `SHOOT_WORKERS=4`）、后端全量 pytest ~5 min、桌面全量 vitest 数分钟。反过来，单包 `pnpm --filter <包> typecheck` 只要**数秒**——别为它收窄，力气花错地方。

**根上没有 `typecheck` / `lint` / 前端 `test` 脚本**（根 `package.json` 只有契约生成、发布门禁、依赖审计、后端 pytest、部署）。三档第 2 档的前端命令都挂在各 app 上，用 `--filter` 取；别在根上找。

## 三档（默认档 1）

1. **改完即验**——只跑点名测试文件 / 用例
2. **交付收尾**——只跑改动所涉包
3. **发布门禁**——仅发布决策时全量 `pnpm release:gate`；非发布要跑就 `--only` / `:lite`

跳档要有具体理由（改了配置 / 依赖 / 契约），写在回复里。命令配方见下文。

## 窄化命令

**后端 pytest**（`cd apps/server`）：点名用例 `uv run pytest tests/test_x.py::test_y -q`；只重跑上次失败 `uv run pytest --lf -q`；按名过滤 `-k "关键词"`。包级 `pnpm test:server:unit`（~5 min，已开 xdist）只在收尾跑。

**前端 vitest**（3.2.6）：点名文件 `pnpm --filter agentcore-desktop exec vitest run <路径>`；点名用例追加 `-t "<用例名>"`；按改动文件反查相关测试 `pnpm --filter <包> exec vitest related --run <改动文件...>`（`related` 是**子命令**不是 flag，且必须带 `--run`，否则进 watch 挂住）。包级 `pnpm --filter <包> test -- --run` 只在收尾跑。

**桌面截图**：`pnpm -C apps/desktop shoot <场景名过滤>` —— **需要看画面时才跑**（何时 → `frontend-preview.md`）；无过滤的全量（数百张）只在发布门禁跑。改完桌面默认仍是点名 vitest，禁止默认 shoot 再读 PNG。

**类型 / lint**：改动落在单包就 `pnpm --filter <包> typecheck|lint`。

## release:gate 分段

段序固定 `backend → contracts → desktop → mobile → admin`。`--only <段>` 只跑一段，`--from <段>` 从该段跑到底（互斥）；`release:gate:lite` 跳过 shoot + smoke，省约 4 min。

**非发布语境禁止裸跑全量 `pnpm release:gate`**——要跑就 `--only` 或 `:lite`。

**失败后怎么续**：修完哪段就 `--from <该段>` 续跑到底（下游段吃上游产物，故用 `--from` 而非 `--only`）。

**发布依据默认是一次不中断的完整全绿**；但改动范围**可证与已绿段无关**时，允许用 `--from <失败段>` 的绿拼接上一轮结果，不必重拍与改动无关的全量截图。三条同时满足才算「可证」：1. 两次运行之间的改动只落在失败段及其下游所属的包；2. 未碰契约 / 生成物（`packages/contract-*`、OpenAPI、`gen:types` 产物）、根配置、依赖清单、跨包共享代码——碰到任一项则上游段结论作废，必须完整重跑；3. 交付说明写明哪几段来自哪次运行、两次之间改了哪些文件。判不准就重跑全量：这条是给「证据明确无关」用的，不是给「感觉应该没事」用的。

## 反空转

- 上次验证之后**没有编辑过任何文件** → 不得重跑同一命令。要重跑须有具体理由（改了配置、装了依赖、确证 flaky）并说明。
- 失败 → 只重跑失败面（`--lf` / 点名文件 / `-t` / `--from <段>`），不从头再来。
- `lint → typecheck → conformance` 这串只在收尾做一次，不在每次小改后串一遍；同一命令连跑数次 = 空转。
- 长命令（全量 pytest / gate / shoot）直接后台化 + `notify_on_output`，别前台反复 `AwaitShell` 轮询。

## 跨包边界

- 只改 A 包 → **不跑 B 包套件**。desktop 改动不需要后端 pytest，反之亦然。
- 跨端 `pnpm gen:types` + `pnpm conformance` **仅当**真动了 `packages/contract-*` / OpenAPI schema / SSE 事件类型 / 桌面 fold（细则见 `protocol-conformance.md`）；没动契约别跑。
- `pnpm -r` 系列够不到 `apps/server`（不在 workspace），别指望它覆盖后端。
- **改共享类型 / 往 `packages/` 搬代码 → 点名 vitest 会「假绿」**：vitest 只转译不做类型检查，把共享类型悄悄窄化了也照样全绿。这类改动**必须**补跑各消费方 `pnpm --filter <app> typecheck`（按实际消费方取 desktop / admin）。

## 接缝排查

判「有后端无前端 / 有前端无后端」为 gap **之前，先 grep `docs/`** 看是否记为有意休眠 / 退役 / ⏳——大量「缺口」是 by-design。

弱证据不冒充 bug。置信五档只对前两档动手：`GAP`（真缺口·修）/ `DRIFT`（漂移·修）/ `RESERVED`（前瞻预留）/ `BY-DESIGN`（有意·记档闭案）/ `UNSURE`（留观察）。探子回报的 GAP 先 Read 源码复核，别信行号。

## 子代理「真跑」不照信

回报含真跑 / 端到端 / 已验证时，主 Agent 用 CLI 核**原始证据**（终稿全文、对账卡字段、`log_timeline` 消息正文），先确认跑的是要验的那个场景。禁止只凭报告摘要采信。禁止把数据内联贴在提示词报成「模型没手抄」；禁止把系统 harvest 用词报成「模型硬写已验收」。
