# NEXUS

**NEXUS 是一个能自我组织的 AI 工作空间。你只需面对一个主 Agent，由它为每件事创建并维护专属 Agent，自动沉淀上下文、记忆与任务——从此不再管理对话。**

> NEXUS is a self-organizing AI workspace. One master agent creates and maintains dedicated agents for every effort—organizing your context, memory, and tasks so you never have to manage conversations again. Docs are **Chinese**.

- 上手跑通 → [`本地开发`](docs/spec/本地开发.md)
- 设计文档总入口 → [`docs/README.md`](docs/README.md)
- AI 工程约定 → [`AGENTS.md`](AGENTS.md)

## 核心特性

- **告别对话列表**：取消「新建对话」，左侧栏固定置顶 **主 Agent** + 动态 **Agents** 列表。
- **主 Agent 统筹 + 后台并行**：小问题主 Agent 当场直答；独立/持续事务由主 Agent 自主创建或分派专属 Agent 在后台并行执行。
- **文件原生记忆体系**：共享记忆 `SHARED.md`、每个 Agent 自己的活档案 `AGENT.md` 与按需记忆 `memory/*.md` 全部以本地 Markdown 落盘，零缓存直读，透明可编辑。
- **本地优先直连执行**：桌面端直连本地 Python 引擎，直接操作全局工作目录、终端、浏览器、MCP 与本机工具。

## 许可与安全

本仓许可 [FSL-1.1-ALv2](./LICENSE)（可看、可改、可内部自用；不得作为竞品对外提供或托管；每个版本满两年后该版本转为 Apache 2.0）。不要提交密钥、`.env`、仓根 `/data/`。漏洞请走私报 → [`.github/SECURITY.md`](./.github/SECURITY.md)。
