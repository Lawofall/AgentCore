---
status: landed
code: （已删除：apps/server/agentcore/runtime/runs/ · runtime/delegate/ · runtime/coordination/ · tools/builtin/delegate/）
related:
  - docs/03-AI核心/运行时总览.md
  - docs/03-AI核心/编排器与CEO主Agent.md
skip_if:
  - 只改单 Agent 回合（读 03-AI核心/编排器与CEO主Agent.md）
---

# Agent 协作模式（已卸）

> **状态**：整层已删除——多 Agent 的 DAG 编排、`delegate` / `replan` 工具、`escalate` 向上通道、`handoff` 收尾便条、`team_brief` 共享口径、写占用（`workspace_lock` 的协作面）、座位 / `vacated_run_ids` / `replaces_run_id`、辩论与审查的多人循环、协作图标记（`team` / `escalation`）与「队员流水」。
>
> **留下的是**：一个 CEO 主 Agent 在单回合里自己思考、调工具、给结论 → [编排器与 CEO 主 Agent](/docs/03-AI核心/编排器与CEO主Agent.md)。回合内用户可插话，但那不是「队员之间通信」→ [运行时三模型与挂起](/docs/03-AI核心/运行时三模型与挂起.md)。

---

## 一、为什么删

判据是主循环（[产品定位 · §二](/docs/01-产品/产品定位与品牌.md)）：**说 → 组 → 看 → 拍 → 收**。

协作图服务的是「组」这一拍。删它的理由不是「做得不好」，而是**它把这一拍变成了用户的负担**：

| 被删的东西 | 服务哪一拍 | 结论 |
|---|---|---|
| `delegate` / `replan` / DAG 编排 | 组 | 用户要先理解「分几个人、谁依赖谁」才能提需求 |
| 协作图（节点 / 边 / 座位 / 幕） | 看 | 图在回答「内部怎么分工」，而用户只想知道「做完了吗、对不对」 |
| `escalate(wait/adjust)` | 拍 | 拍板被拆成「队员卡上的定向问题」，与用户对 CEO 说话的主回路并行 |
| `handoff` 交接便条 | 收 | 便条是给下一棒的机器读者写的，用户读到的是一份不像人话的摘要 |
| 座位 / `replaces_run_id` / `continue_from_run_id` | 组 | 「同一个队员接着干」是内部概念，用户只关心产物改没改对 |

三条硬理由：

1. **单 Agent 已经能做完绝大多数回合**：模型自己多轮调用工具（读、搜、跑命令、写文件）就覆盖了「分工」的收益，而 DAG 的调度成本、跨节点上下文传递损失、失败面的组合爆炸都是净负。
2. **图的读法没有唯一答案**：同一回合可以被画成树、星、链、幕；团队反复调整「谁在哪个节点」的视觉语义，说明这个抽象本身不稳。删掉之后，「一回合一条时间线」没有歧义。
3. **每一层协作都要付两份代价**：写侧（提示词里解释怎么组队）与读侧（前端解释图怎么读）。单 Agent 只付一份。

## 二、拆的时候顺带纠正了什么

| 旧状 | 现状 |
|---|---|
| 时间线有 8 种 step（含 `team` / `escalation`），其中两种只是图标记 | 6 种：`reasoning` / `content` / `tool` / `checkpoint` / `approval` / `user_interjection` |
| 执行态是协作图投影（`agents` / `runs` / `acts` / `progress` / `deliveryStatus`） | `Execution` 塌成 `{ status, userInterjections, attestedOutcome }`；步骤时间线归 `message.process` |
| `delegate` 的调用步被 `team` 标记顶替 | `delegate` 不再是 marker-standin；历史日志里的调用现在如实画成工具行，不再静默消失 |
| 输入区有「统筹」开关（`delegate_mode` / `prefer_delegate` 贯穿 UI→RPC→装配） | 整条链路删除；装配函数已不接收该参数 |
| `ContextBlockWire.channel` 有 28 个标签（含 `team_position` / `dependency` / `deliverable` / `gate_notes` / 辩论各阶段） | 7 个：`system` / `tools` / `history` / `request` / `materials` / `workspace` / `interjection` |

## 三、留在别处的

| 主题 | 现在在哪 |
|---|---|
| CEO 是谁、工具面怎么装、限流怎么续跑 | [编排器与 CEO 主 Agent](/docs/03-AI核心/编排器与CEO主Agent.md) |
| 回合、检查点、挂起与恢复 | [运行时三模型与挂起](/docs/03-AI核心/运行时三模型与挂起.md) |
| 思考 / 正文 / 工具的时间线怎么折 | [SSE 事件与录制回放](/docs/03-AI核心/SSE事件与录制回放.md) |
| 上下文块怎么组装、怎么展示 | [上下文传递可视化](/docs/03-AI核心/上下文传递可视化.md) |
| 前端怎么画这条时间线 | [前端UX设计](/docs/04-前端/前端UX设计.md) |

## 四、否决（不复活）

| 项 | 状态 |
|---|---|
| 可保存 Team / 上架 Agent（A2A 可发现实体） | **否决**；拆法写用户技能，不另立实体 |
| 便签墙 / worker 侧向广播 | **否决** |
| 树级共享 Semaphore | **否决**（父子互等死锁） |
| 独立 Arena / 全屏对比透镜 | **否决** |
| 用「多 Agent」当卖点 | **否决**；卖点是产物，不是内部分工 |
