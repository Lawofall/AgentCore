---
status: blueprint
---

# Agent 调度与引擎

NEXUS 核心运行时：**严格 2 层调度权 + 默认聚焦、按需跨区视野 + 4 个正交管理原语 + 纯 FIFO 后台调度 + 纯无状态单回合 ReAct 引擎**。

## 一、2 层调度与 4 个原子管理原语

- **调度权严格 2 层**：只有每用户唯一的**主 Agent**（`is_master = true`）持有以下 4 个原语（全部 `ApprovalLevel.NEVER` 免审批）；普通 Agent 扁平同级，不能创建子 Agent 或互相派活。
- **视野默认聚焦、按需跨区与硬隔离**：
  - 普通 Agent 默认只注入自己的 `AGENT.md` 与 `memory/`；需要参考其他 Agent 时可按需只读搜索 `~/.agentcore/users/<user_id>/agents/` 或调用 `search_messages`（提示词约定不越权改他人档案）。
  - 单 Agent 若在 `config.json` 中关闭 `allow_cross_agent_read`，后端在上下文、文件读取/搜索与 `search_messages` 上硬锁定仅限自身目录与自身消息。
  - 单 Agent 若在 `config.json` 中关闭 `master_accessible`，则不进入主 Agent `<agent_roster>`，且后端硬拒主 Agent 对其调用 `inspect_agent` / `send_to_agent` / `delete_agent`、读取其档案或检索其消息。

| 原语 | 签名与行为 |
|---|---|
| **生** | `create_agent(name, agent_md, initial_task?, auto_start=True)`：写入初始 `AGENT.md`；含 `initial_task` 且 `auto_start=True` 时经 `enqueue_agent_turn` 后台开跑并**异步立刻返回**；广播 `agents_changed` |
| **死** | `delete_agent(agent_id, reason?)`：软删普通 Agent（硬拦 `is_master`）；若运行中先取消；将磁盘档案移入 `.trash/<id>/`（不删业务目录产物）；广播 `agents_changed` |
| **读** | `inspect_agent(agent_id, recent_messages=8)`：返回目标完整 `AGENT.md` + `memory/` 触发索引 + 最近若干条 `agent_messages` |
| **说** | `send_to_agent(agent_id, instruction, auto_start=True)`：投递 `source='master'` 任务并经 `enqueue_agent_turn` 后台开跑，**立即异步返回** |

> **严格异步铁律**：`create_agent` 与 `send_to_agent` 绝不同步 `await` 子 Agent 跑完，防止主入口卡死与 `ask_user` / 审批死锁。合并与拆分由这 4 个原语组合完成。
> **分流红线**：只要是独立任务或可能持续展开的主题，偏积极新建/分派后台运行（先扫 `<agent_roster>`，属已有事务优先 `send_to_agent`），主 Agent 简短确认收口；一次性随口问答当场直答；绝不自动删刚跑完且用户未读的 Agent；取务实事务名（不硬拼「Agent」后缀）；附件透传本机路径，零拷贝。

## 二、FIFO 队列、挂起恢复与后台闭环

- **统一调度入口**：一切回合触发收口到 `enqueue_agent_turn(agent_id, content, source)`（`source` 为 `'user' | 'master'`，开放字符串预留 `'schedule' | 'event'`）。
- **单 Agent 纯 FIFO 串行，多 Agent 并行**：每个 `agent_id` 拥有独立内存 FIFO 队列，运行中收到新消息一律排队（无 `steer` 中途插话状态机；中途改向点「停止」再发）。不同 Agent 互不阻塞。
- **挂起与恢复**：
  - 进程存活时：遇 `ask_user` 或高危审批，落库 `status='waiting_user'` + `pending_interaction` 并在内存 `asyncio.Event` 原地挂起；用户提交后毫秒级唤醒接跑。
  - 进程重启后：不做跨进程栈序列化；启动时将残留 `'running'` 标为 `'interrupted'`；残留 `'waiting_user'` 卡片留界面，用户事后回答作为续接输入新起一轮。
- **后台闭环**：后台正常跑完 → `status='completed'` + 置 `has_unread=true` + 广播 `agent_state`（不向主 Agent 刷屏、不弹 OS 通知）；后台进入 `waiting_user` → 广播 `agent_state`，侧栏亮琥珀标，窗口未聚焦时发轻量 OS 通知。

## 三、无状态 ReAct 引擎与熔断（`runtime/engine/`）

- **零向上依赖**：`runtime/engine/` **绝不 import `agents/` 或 `db/`**；只收纯内存上下文、工具注册表与回调，产出正文/思考/`tool_steps`/用量与终态。持久化、推流与队列全归 `agents/runner.py`。
- **同窗瘦身**：单回合内工具输出逼近上下文上限时，截断过长单次输出或折叠本回合早期工具体。
- **无人值守硬熔断**：
  - **步数天花板**：默认 25 步（单 Agent 可在 `config.json` 的 `max_steps` 覆盖，范围 5–100），到达上限强制收口，输出已完成进展与卡点；
  - **墙钟超时**：取消未完成工具并保存已产出部分；
  - **连续同错熔断（spin-breaker）**：连续相同工具错误或空转立即中止并提示，杜绝后台烧 Token；
  - **用户停止**：`POST /v1/agents/{id}/stop` 保留已生成正文与工具步骤。
- **并发写冲突保护**：工具层维护进程内**路径 / Git 仓库级 `asyncio.Lock` 表**；不同路径完全并发，同路径写或同 Git 仓库写自动串行排队。
- **LLM 容错**：叶层按「凭据切换 → 进程级 429 冷却 → 瞬时退避 → 未提交正文前空闲超时重试」链路执行；已提交正文后流中断仅保留半成品不整轮重跑。
