---
status: reference
---

# NEXUS 文档索引

面向 AI 开发与工程维护的总入口。`docs/spec/` 为产品、架构、契约与运维权威事实（What / Why）；[`docs/rules/`](/docs/rules/) 为 AI 编码与操作红线（How，索引见 [`AGENTS.md`](/AGENTS.md)）。仓封面 → [`README.md`](/README.md)。

| frontmatter `status` | 含义 |
|---|---|
| `landed` | 主体已落地 |
| `blueprint` | 已确认的目标架构 |
| `reference` | 入口 / 索引 / 规格速查 |

## 按任务检索

| 我要… | 先读 |
|---|---|
| 了解 NEXUS 定位、勿增实体判据与统一术语 | [产品定位与术语](/docs/spec/产品定位与术语.md) |
| 上手跑通本地开发环境与常用命令 | [本地开发](/docs/spec/本地开发.md) |
| 看整体分层、目录边界、核心表、REST API 与 2+8 SSE | [系统架构与接口](/docs/spec/系统架构与接口.md) |
| 改主 Agent 调度、4 原语、FIFO 队列、ReAct 引擎与熔断 | [Agent 调度与引擎](/docs/spec/Agent调度与引擎.md) |
| 改 `SHARED.md` / `AGENT.md` / `memory/`、滑动窗、`search_messages` 与工具审批 | [记忆上下文与工具](/docs/spec/记忆上下文与工具.md) |
| 改前端三栏壳、单一 Store、`agentStreamManager`、UI Pattern 与成本展示 | [前端架构与UI规范](/docs/spec/前端架构与UI规范.md) |
| 改认证会话、IDOR/CSRF、计费台账、多厂商 LLM 坑、Admin 或实时通知 | [认证安全与计费](/docs/spec/认证安全与计费.md) |
| 改部署拓扑、Compose/gVisor、发版协同、门禁或回滚 | [部署与发布门禁](/docs/spec/部署与发布门禁.md) |
| 查产品 AI 失败 trace、`log_timeline` CLI 与事件词表 | [日志与排障指南](/docs/spec/日志与排障指南.md) |
| 查工程执行规则（编码/验证/发版/取证红线） | [`AGENTS.md`](/AGENTS.md) · [`docs/rules/`](/docs/rules/) |
