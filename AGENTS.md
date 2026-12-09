# AGENTS.md

仓库根的这个文件是**工作约定入口**，给任何 AI / 人读，与编辑器无关。设计文档在 `docs/01`–`05`；AI 执行约束（规则正文）在 [`docs/06-工程规则/`](./docs/06-工程规则/)，本文件是它的索引。

## 新会话冷启动

1. 定位任务 → [`docs/索引.md`](./docs/索引.md)「任务路由」
2. 跑通项目 → [`docs/02-架构/本地开发.md`](./docs/02-架构/本地开发.md)
3. 产品是什么 → [`README.md`](./README.md)

## 决策权限

项目采用「AI 全程开发、人做决策」模式，多 Agent 并行开发。

| AI 自主决定 | AI 提案 → 人确认 | 人直接决定 |
|---|---|---|
| 实现细节、Bug 修复（不改契约）、测试/重构 | 架构选型、新依赖、设计文档修改 | 功能范围、需求变更、发布决策 |

遇需人决策的节点，立即暂停并清晰描述问题和备选方案。

## 硬约束（常驻细则 → [`docs/06-工程规则/开发约定.md`](./docs/06-工程规则/开发约定.md)）

- **设计纪律**：正向推导「用户需求 → 产品设计 → 技术实现」。动手前答三问：谁用 / 解决什么真实问题 / 产品上如何呈现。为复用旧实现而裁剪需求 → 停。
- **证据按问题选**：**默认不打开生产日志**。禁止用一窗日志推断「通常如此」，禁止用日志压过 HEAD 或已确认设计，禁止编造观测值与生产 ID；用户对话正文不进仓。对照表 → `docs/06-工程规则/日志与凭据.md`。
- **补丁绊线**：满足任一先停、提根因重设计——需新增兜底/对账/自愈/特例逻辑；同一根因改 ≥2 层；同一接缝第 3 次打补丁。拦截类提案 → `docs/06-工程规则/提示词设计.md`。
- **拆文件**：按职责 / 变更原因拆，不按行数。单一内聚可上千行不动。
- **编辑安全**：禁止用脚本批量改源码；用精确替换（`replace_all` 逐文件）；改完用 Read 自检。
- **并行开发 Git 约束**：`git status` / `git diff` 不代表本会话改动。用 Read 校验自己的改动；git 对不上是并行噪音，接受并继续；禁止排查 git 内部；仅用户明确要求才跑 git，非请勿 commit。
- **验证范围**：默认点名用例，**禁止默认全量** `pnpm release:gate`。细则 → `docs/06-工程规则/验证与渲染冒烟.md`。
- **规则使用**：未命中的按需规则不要翻（防上下文膨胀）。

## 规则索引（11 篇，`docs/06-工程规则/*.md`）

frontmatter 四键：`status: reference`（docs 文类约定）+ `description`（何时读）/ `globs:`（碰到这些路径自动带上）/ `alwaysApply: true`（常驻）。**命中才读，别通读。**

| 规则 | 何时读 | 触发 |
|---|---|---|
| `开发约定` | 开工必读：决策权限、八条硬约束（一行式）、开发准则 | 常驻 |
| `验证与渲染冒烟` | 改完要跑验证、排查接缝/漂移；跑 gate / 全量 pytest / 全量 vitest / `pnpm shoot` 前；要看画面时的离线预览与截图冒烟 | 按需 |
| `发布与部署` | 用户说「部署 / 上线 / 发版」 | 按需 |
| `协议一致性` | 改 SSE 事件→fold、run 树投影、resume/审批状态机、后端事件契约 | 桌面 `renderer/protocol`·`stores/execution`·`services/sse`、`packages/protocol-*`·`contract-types`、后端 `runtime/events`·`api/sse.py` |
| `提示词设计` | 改产品 AI 提示词、或想加硬拒/软警告 | 按需 |
| `日志与凭据` | 用户贴 32-hex / UUID / 排查包、明说查失败 / 巡检；或本地真跑 LLM 凭据与限流 | 按需 |
| `后端改动` | 写 FastAPI 路由 / Schema / 认证 / 错误、ORM / Repository / 迁移、agentcore 日志 | `**/router.py`·`**/schemas.py`·`**/service.py`·`**/models.py`·`**/repository.py`·`**/alembic/**`·`agentcore/**/*.py` |
| `配色与排版` | 写产品 UI 颜色、字号 / 间距 / 圆角 | 三端 `renderer|admin|website` 的 tsx/css、`packages/design-tokens/**` |
| `布局与页头` | 改页面、壳、`PageContainer`、对话列宽、页头 | `renderer/pages/**`·`components/layout/**`·`components/ui/**`·`ChatView.tsx` |
| `跨端与界面方案` | 改跨端结构 / 能力减法 / fold 归属；一处界面有 ≥2 套改法要人在真实窗口里拨 | `renderer/lib/capabilities.ts`·`renderer/main.tsx`·`components/layout/**`·`pages/**`·`apps/mobile/**` |
| `文档治理` | 写/改 `docs/`（含 `06-工程规则`）或本文件 | `docs/**`·`AGENTS.md` |

## 规则怎么维护

- 真源是 `docs/06-工程规则/*.md`，本文件只是索引。加 / 删 / 改名 / 合并规则 → 同步上面那张表。
- 产品侧镜像 `AgentCore/rules/*.md` 由 `pnpm sync:rules` 生成（`sync:rules:check` 对账，跑在 CI contracts 与 `release:gate`），**勿手改**。
- 写不写一条规则：下一个 AI 不读会不会重复踩坑？会 → 追加进已有篇，细节下沉 `docs/01`–`05`。细则 → `docs/06-工程规则/文档治理.md`。
