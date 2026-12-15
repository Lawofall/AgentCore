---
status: blueprint
---

# 前端架构与 UI 规范

NEXUS 前端收敛为**三栏极简布局 + 单一 Zustand Store + 脱离 React 生命周期的流式管理器**（彻底淘汰旧 16+ Store、IndexedDB 离线对账、协议 fold 引擎、空白草稿态与分屏）。视觉与布局硬规则见 [前端视觉与布局](/docs/rules/前端视觉与布局.md) 与 [跨端与界面方案](/docs/rules/跨端与界面方案.md)。

## 一、三栏布局与路由（无草稿原则）

复用 `AppShell`（`<768px` 自动收成 ☰ overlay 侧栏 + 右坞全屏 sheet）与主列 `max-w-3xl` 规范：

```text
┌───────────────────┬────────────────────────────────────┬──────────────────────┐
│ 左侧栏 Sidebar    │ 主列 AgentPage (max-w-3xl)          │ 右侧抽屉 SidePanel    │
│ [搜索 ⌘K]         │ 轻顶栏: 事务名 · 模型    [PanelRight]│ （默认收起，可调宽）  │
│ ★ 主 Agent  [状态]│ 消息时间线 (Markdown/ToolLine/卡)  │  · 档案 (AGENT.md)    │
│ 事务 [+] (3态指示)│ ────────────────────────────────── │  · 记忆 (单层钻取)    │
│ 事务 [+] (3态指示)│ [输入框 + 附件 + 发送/停止 + 排队] │  · 配置 (平面流表单)  │
│ 用户 / 设置       │                                    │                      │
└───────────────────┴────────────────────────────────────┴──────────────────────┘
```

- **路由**：`/` 固定承载**主 Agent**（登录后 `GET /v1/agents/master` 初始化直达）；`/agents/:id` 承载对应普通 Agent；两者共用 `AgentPage`，切换只换 `agentId`、不卸载外壳。
- **侧栏 `AgentSidebarList`**：顶部 `[搜索 ⌘K]` + 置顶「主 Agent」+ 扁平「事务」列表（标题行右侧提供克制 `+` 新建入口，收起态在列表 Popover 顶部也提供；直接显示务实事务名，排序 `pinned` 优先 → 最近活跃，右键提供重命名/置顶/复制配置新建/删除）；状态指示仅 3 态：`waiting_user`（琥珀标） > `running`（动态圆点） > `has_unread`（静默提示点，点进清零）。
- **手动创建与深度定制**：点击 `+`、右键「复制配置新建」或 `⌘K`「新建 Agent」打开 `size="lg"` 渐进式弹窗（默认可见事务名称、初始活档案；通栏轻量折叠行展开平面流 `AgentConfigForm` 深度定制模型、工作目录、5 组工具开关、MCP 范围、知识隔离、主 Agent 调度权限与步数上限），提交后立即落库并跳转 `/agents/:id`。创建后在右侧抽屉「配置」Tab 随时修改。
- **右侧抽屉 `AgentProfileDrawer`**：可拖拽调宽（340–600px，默认 400px），顶部单行下划线 Tab（「档案」「记忆」「配置」）+ 刷新/关闭。档案预览直接铺在画布不套外框；记忆列表采用单层钻取（点击进详情、`← 返回列表`，删除必经 `ConfirmDialog`）；配置采用零卡片平面流，恢复默认需确认，反馈走全局 Toast。
- **设置页（`/more`）**：桌面端采用**单侧栏模式**（设置导航替代主侧栏，顶部固定 `← 返回应用`），内容区居中 `max-w-2xl`（用量宽表可至 `max-w-3xl`），全页遵循**零卡片平面流（Surface Depth ≤ 1）**：分组小标题 + 1px 细分割线，开关/单选/枚举即时生效，低频重操作（修改密码、编辑连接、删除）收进 `Dialog`；已移除旧独立 `/toolbox` 一级导航与 `/files` 文件页。**否决**：不再做「全局默认工作目录的本机文件浏览器」——它只认全局目录（绑了专属目录的 Agent 产物看不见），且上传/预览/重命名都要重做一遍，不如交给系统文件管理器；真需要按 Agent 看产物时，以工具箱货架 + 该 Agent 作用域内的文件视图为形态另起设计。`/more` 集中管理账号级资产与外部连接，分组为「账户（账户设置 / 用量）」「工作空间（共享记忆 / 环境信封）」「连接（模型与服务商 / 联网搜索 / MCP 服务）」「偏好（通用 / 快捷键 / 关于）」，主 Agent 抽屉提供「共享记忆」快捷入口。

## 二、状态与流式管理

- **单一 `useAgentStore`**（`stores/agents.ts`，零客户端离线缓存）：维护 `masterId`、`agents`、`agentOrder` 与按需懒加载的 `sessions[agentId]`（`messages` 直接对应后端 `agent_messages`、`streamingMessageId`、`queuedCount`、`draftInput`）。
- **模块级 `agentStreamManager`**（`services/agentStream.ts`，脱离 React `useEffect`）：
  - `startChat(agentId, payload)`：发起 `POST /v1/agents/{id}/chat`，写入 Store；切走不中断。
  - `attachStream(agentId)`：点进 `running` 后台 Agent 时接入 `GET /v1/agents/{id}/stream`（先缓冲后增量）。
  - **全局 `/v1/realtime`**（挂在 `AppShell`）：收 `agents_changed` 刷新列表；收 `agent_state` 原地更新状态点，窗口未聚焦且为 `waiting_user` 时发 Electron OS 通知。
- **核心 6 文件**：`stores/agents.ts`、`services/agents.ts`、`services/agentStream.ts`、`components/sidebar/AgentSidebarList.tsx`、`components/agent/AgentProfileDrawer.tsx`、`pages/AgentPage.tsx`。

## 三、UI 三层体系与 Pattern 映射

- **L1 Token**（`packages/design-tokens`）→ **L2 Primitive**（`components/ui/index.ts`）→ **L3 Pattern**（产品级壳）。

| Pattern | 场景与约定 | 指针 |
|---|---|---|
| `PageHeader` | h1 单行 + 可选同行 meta/右动作（统一 `size="sm"`），禁副标题；窄屏返回栏已点名则不画 h1 | `components/ui/` |
| `SurfaceRow` / `SettingRow` | 导航与列表行 / 设置平面流内容行（默认无外框 `flat`，以 1px 细分割线组织，禁止孤立单行套卡片）；长文本用 `truncate`、悬停动作才进流 | `SurfaceRow*` / `SettingRow` |
| `SettingField` / `Checkbox` | 表单字段包装（`Input`/`Textarea`/`Select` L2 默认 `w-full`，错误一律 `text-destructive`）与统一勾选框 | `SettingField` / `components/ui/` |
| `CatalogTile` | 仅用于独立货架视图，**禁止**用于设置页与侧抽屉配置项 | `CatalogTile` |
| `SectionTabs` / `SegmentedControl` / `TabChip` | 页内分区切块（accent 胶囊）/ 表单互斥切换 / 右坞已开文档标签 | `components/ui/` |
| `DecisionCard` / `ConfirmDialog` | `ask_user` / 审批 / 删除确认；动作组右下 `justify-end`（取消 `outline` → 主 `primary`） | `DecisionCard` / `ConfirmDialog` |
| `EmptyHint` | 标题 `还没有{名词}` + 最多一句 hint + 可选主操作 | `EmptyHint` |
| `BrandMark` | 登录 / TitleBar / 侧栏 / 关于（仅 Latin `font-brand`） | `brand/BrandMark.tsx` |
| `CommandPalette` / `FindBar` | `Cmd+K` 全局检索 / `Cmd+F` 当前已加载消息查找；页内筛选用 `SearchField` | `CommandPalette` |

- **动效**：时长 `--motion-duration-fast`（150ms）/ `--motion-duration`（200ms）；正在运行的过程标题走 `data-live-flow`（1.8s 流光），流尾光标走 `data-stream-caret`，尊重 `prefers-reduced-motion`。
- **规范巡检**：`node scripts/check-ui-tokens.mjs --src apps/desktop/src/renderer`（禁自定义 px 字号、禁 `rounded-sm/md/2xl/3xl`、禁硬编码色/hex、禁直接写 `localStorage`——统一走 `uiStorage`）。

## 四、前端成本呈现与限流口径

- **货币单位**：后端整数 nano-CNY（展示 = `nano / 1e9`）；平台模式显「积分」（1 积分 = ¥1），BYOK 模式显「¥」，0 成本显「—」，`<0.01` 显「<0.01 积分」/「<¥0.01」。
- **三级呈现**：气泡 meta 只写积分/¥ + 秒数；详情弹出层展现 token 树（输入含缓存命中/未命中、输出含思考与速度 `输出token ÷ generation_ms`，输出 <10 或 <250ms 不出速度）与 `TTFT`（`1.8s`）；账户用量页仅展示「本月/今日已用 + 30 日趋势 + 按模型活动表」（已移除账户级额度上限条）。
- **限流与零产出回滚**：`RATE_LIMITED` / `LLM_RATE_LIMIT` 的 `retry_after > MAX_RETRY_AFTER`（30s，`@agentcore/contract-types`）时不展示重试按钮；发送后未产出任何思考/正文/工具即失败或取消时，撤回气泡并把文本退回输入框草稿。
