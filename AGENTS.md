# AGENTS.md

面向所有 AI 开发工具的仓库入口。设计权威在 [`docs/spec/`](./docs/README.md)；工程执行规则在 [`docs/rules/`](./docs/rules/)。

## 冷启动与按需检索

1. 跑通项目 → [`docs/spec/本地开发.md`](./docs/spec/本地开发.md)
2. 查架构 / 接口 / AI / 前端 / 运维设计 → [`docs/README.md`](./docs/README.md)（按任务直达对应 `docs/spec/*.md`）
3. 产品定位 → [`README.md`](./README.md) · [`docs/spec/产品定位与术语.md`](./docs/spec/产品定位与术语.md)

## 决策权限

项目采用「AI 全程开发、人做决策」模式，多 Agent 并行开发。

| AI 自主决定 | AI 提案 → 人确认 | 人直接决定 |
|---|---|---|
| 实现细节、Bug 修复（不改契约）、测试/重构 | 架构选型、新依赖、设计文档修改 | 功能范围、需求变更、发布决策 |

遇需人决策的节点，立即暂停并清晰描述问题和备选方案。

## 硬约束（常驻摘要 → [`docs/rules/开发约定.md`](./docs/rules/开发约定.md)）

- **设计纪律**：正向推导「用户需求 → 产品设计 → 技术实现」。动手前答三问：谁用 / 解决什么真实问题 / 产品上如何呈现。为复用旧实现而裁剪需求 → 停。
- **证据按问题选**：**默认不打开生产日志**。禁止用一窗日志推断「通常如此」，禁止用日志压过 HEAD 或已确认设计，禁止编造观测值与生产 ID；用户对话正文不进仓。细则 → [`docs/rules/日志与凭据.md`](./docs/rules/日志与凭据.md)。
- **补丁绊线**：满足任一先停、提根因重设计——需新增兜底/对账/自愈/特例逻辑；同一根因改 ≥2 层；同一接缝第 3 次打补丁。拦截类提案 → [`docs/rules/提示词设计.md`](./docs/rules/提示词设计.md)。
- **拆文件**：按职责 / 变更原因拆，不按行数。单一内聚可上千行不动。
- **编辑安全**：禁止用脚本批量改源码；用精确替换；改完用 Read 自检。
- **并行开发 Git 约束**：`git status` / `git diff` 不代表本会话改动。用 Read 校验自己的改动；git 对不上是并行噪音，接受并继续；禁止排查 git 内部；仅用户明确要求才跑 git，非请勿 commit。
- **验证范围**：默认点名用例，**禁止默认全量** `pnpm release:gate`。细则 → [`docs/rules/验证与渲染冒烟.md`](./docs/rules/验证与渲染冒烟.md)。
- **规则使用**：未命中的按需规则不要翻（防上下文膨胀）。

## 规则路由表（9 篇，`docs/rules/*.md`）

**命中才读，别通读。** 产品侧镜像 `AgentCore/rules/*.md` 由 `pnpm sync:rules` 从 `docs/rules/` 单向生成（`pnpm sync:rules:check` 对账），**勿手改**。

| 规则 | 何时读 / 命中路径 |
|---|---|
| [`开发约定`](./docs/rules/开发约定.md) | 常驻：决策权限、八条硬约束、开发准则 |
| [`后端改动`](./docs/rules/后端改动.md) | 写 FastAPI 路由 / Schema / ORM / 迁移 / agentcore 日志（`apps/server/agentcore/**/*.py`） |
| [`前端视觉与布局`](./docs/rules/前端视觉与布局.md) | 写三端 `renderer\|admin\|website` tsx/css、`packages/design-tokens/**`、页面/壳/`PageHeader` |
| [`跨端与界面方案`](./docs/rules/跨端与界面方案.md) | 改 `capabilities.ts` / `main.tsx` / `layout/**` / `pages/**` / `apps/mobile/**` |
| [`提示词设计`](./docs/rules/提示词设计.md) | 改产品 AI 提示词、或想加硬拒/软警告/扫自由文 |
| [`验证与渲染冒烟`](./docs/rules/验证与渲染冒烟.md) | 改完跑验证、排查接缝/漂移；跑 `release:gate` / 全量测试 / `pnpm shoot` 前 |
| [`发布与部署`](./docs/rules/发布与部署.md) | 用户说「部署 / 上线 / 发版」 |
| [`日志与凭据`](./docs/rules/日志与凭据.md) | 用户贴 32-hex / UUID / 排查包、明说查失败/巡检；或本地真跑 LLM 凭据 |
| [`文档治理`](./docs/rules/文档治理.md) | 写/改 `docs/**` 或本文件 |
