# AGENTS.md

仓库根的这个文件是**工作约定入口**，给任何 AI / 人读，与编辑器无关。规则正文在 [`rules/`](./rules/)，`docs/` 是设计与运维文档。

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

## 硬约束（全文 → [`rules/dev-process.md`](./rules/dev-process.md)）

- **设计纪律**：正向推导「用户需求 → 产品设计 → 技术实现」。动手前答三问：谁用 / 解决什么真实问题 / 产品上如何呈现。为复用旧实现而裁剪需求 → 停。
- **证据按问题选**：**默认不打开生产日志**。禁止用一窗日志推断「通常如此」，禁止用日志压过 HEAD 或已确认设计，禁止编造观测值与生产 ID；用户对话正文不进仓。对照表 → `rules/conversation-logs.md`。
- **补丁绊线**：满足任一先停、提根因重设计——需新增兜底/对账/自愈/特例逻辑；同一根因改 ≥2 层；同一接缝第 3 次打补丁。拦截类提案 → `rules/prompt-design.md`。
- **拆文件**：按职责 / 变更原因拆，不按行数。单一内聚可上千行不动。
- **编辑安全**：禁止用脚本批量改源码；用精确替换（`replace_all` 逐文件）；改完用 Read 自检。
- **并行开发 Git 约束**：`git status` / `git diff` 不代表本会话改动。用 Read 校验自己的改动；git 对不上是并行噪音，接受并继续；禁止排查 git 内部；仅用户明确要求才跑 git，非请勿 commit。
- **验证范围**：默认点名用例，**禁止默认全量** `pnpm release:gate`。细则 → `rules/verify-scope.md`。
- **规则使用**：未命中的按需规则不要翻（防上下文膨胀）。

## 规则索引（16 条，`rules/*.md`）

frontmatter 三键：`alwaysApply: true` = 常驻；`globs:` = 碰到这些路径自动带上；都没有 = 按需。**命中才读，别通读。**

| 规则 | 何时读 | 触发 |
|---|---|---|
| `dev-process` | 开工必读：冷启动、决策权限、硬约束 | 常驻 |
| `verify-scope` | 改完要跑验证、排查接缝/漂移；跑 gate / 全量 pytest / 全量 vitest / `pnpm shoot` 前 | 按需 |
| `deploy` | 用户说「部署 / 上线 / 发版」 | 按需 |
| `protocol-conformance` | 改 SSE 事件→fold、run 树投影、resume/审批状态机、后端事件契约 | 桌面 `renderer/protocol`·`stores/execution`·`services/sse`、`packages/protocol-*`·`contract-types`、后端 `runtime/events`·`api/sse.py` |
| `frontend-preview` | 要离线看某个 AI 态、或对不准的渲染要截图冒烟 | 按需 |
| `prompt-design` | 改产品 AI 提示词、或想加硬拒/软警告 | 按需 |
| `conversation-logs` | 用户贴 32-hex / UUID / 排查包，或明说查失败 / 巡检 | 按需 |
| `local-llm-dogfood` | 本地真跑 LLM（eval / probe / 产品回合）凭据与限流 | 按需 |
| `api` | 写 FastAPI 路由、Schema、认证、错误处理 | `**/router.py`·`**/schemas.py`·`**/service.py`·`**/middleware/**` |
| `database` | 写 ORM 模型、Repository、Alembic 迁移 | `**/models.py`·`**/repository.py`·`**/database.py`·`**/alembic/**` |
| `logging` | 写 agentcore 日志 | `apps/server/agentcore/**/*.py` |
| `color-tokens` | 写产品 UI 颜色（Tailwind / CSS） | 三端 `renderer|admin|website` 的 tsx/css、`packages/design-tokens/**` |
| `desktop-layout` | 改页面、壳、`PageContainer`、对话列宽 | `renderer/pages/**`·`components/layout/**`·`components/ui/**`·`ChatView.tsx` |
| `cross-platform-frontend` | 改跨端结构、能力减法、fold 归属 | `renderer/lib/capabilities.ts`·`renderer/main.tsx`·`components/layout/**`·`pages/**`·`apps/mobile/**` |
| `ui-schemes` | 一处界面有 ≥2 套改法、要人在真实窗口里拨 | 按需 |
| `doc-governance` | 写/改 `docs/`、`rules/` 或本文件 | `docs/**`·`rules/**`·`AGENTS.md` |

## 规则怎么维护

- 真源是 `rules/*.md`，本文件只是索引。加 / 删 / 改名规则 → 同步上面那张表。
- 产品侧镜像 `AgentCore/rules/*.md` 由 `pnpm sync:rules` 生成（`sync:rules:check` 对账），**勿手改**。
- 写不写一条规则：下一个 AI 不读会不会重复踩坑？会 → 追加进已有 `{关注点}.md`，细节下沉 `docs/`。细则 → `rules/doc-governance.md`。
