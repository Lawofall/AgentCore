---
status: landed
code: （已删除：apps/server/agentcore/messaging/ · api/routes/messages.py · db/models/chat.py · apps/desktop/src/renderer/components/messages/）
related:
  - docs/05-平台与运维/通知与实时通道.md
skip_if:
  - 只改通知 / 实时信号（读 05-平台与运维/通知与实时通道.md）
---

# 消息 IM（已卸）

> **状态**：整层已删除——人↔人单聊、内测全员群、官方号广播会话、好友申请 / 通讯录 / 资料卡、隐私三档（`discoverable` / `who_can_dm` / `who_can_friend`）、拉黑、回复 / @ / 撤回 / 编辑、群治理（踢人 / 禁言 / 群管理员）、Admin「内测群」控制台。
>
> **留下的是两件与 IM 无关的东西**，现在各归各位 → [通知与实时通道](/docs/05-平台与运维/通知与实时通道.md)：`product_notices`（公告 = 单一真相源）与 `GET /v1/realtime`（账号级信号总线，原名 `ChatHub`，现在 `agentcore/realtime/`）。

---

## 一、为什么删

判据是主循环（[产品定位 · §二](/docs/01-产品/产品定位与品牌.md)）：**说 → 组 → 看 → 拍 → 收**。

| 被删的东西 | 服务哪一拍 | 结论 |
|---|---|---|
| 好友申请 / 通讯录 / 资料卡 / 隐私档 | 无 | 答不上一拍 |
| 单聊 / 群聊 / 官方号会话 | 无 | 答不上一拍，且永远打不过微信的社交图 |
| 回复 / @ / 撤回 / 编辑 | 无 | 只在「有群」时才有意义，群也没了 |
| 内测全员群 + 治理 | 无（社区价值可被外部社群替代） | 留着要养审核 / 禁言 / 多 worker 实时 |

三条硬理由：

1. **网络效应为零且不会变正**：内测规模下社交图是空房间，比没有入口更伤人。
2. **真需求已被别的原语覆盖**：「把这对话 / 文件给同事看」走 `sharing`（公开链接快照）与 `folder_members`（协作桌，邀请制、精确找人）；协作桌从来不需要好友图（旧文档自己写着「非好友仍可搜邀」）。
3. **持续收费**：反滥用、审核、IDOR 面、`多 worker 实时`、手机跟版，以及「通用建群 / 人+AI 混合群」两个永远在路上的提案。已落地不是保留理由。

## 二、拆的时候顺带纠正了什么

| 旧状 | 现状 |
|---|---|
| 公告 publish 一次写两处（`product_notices` + 官方号 `system_card`） | 只写 `product_notices`，三面各读各的（违反「呈现一处」） |
| 实时总线住在 `messaging/hub.py`，`presence` 依赖 `chat_members` | 抽成 `agentcore/realtime/`；`EventHub` 只管账号可达性，`presence` 随 IM 删除 |
| 协作桌邀请要好友建议 + 隐私档 + 拉黑挡邀请 | 精确用户名 / ID（`GET /v1/users/search`）+ 所有者移除成员 |
| 注册 / `/me` 兜底「自动入群 / 官方号」 | 已去掉，注册只建账号 |

## 三、数据

迁移 `e4c9b2d7f1a6_drop_im_layer` 直接 `DROP TABLE`：`chat_messages` / `chat_members` / `chats` / `friend_requests` / `friendships` / `user_blocks` / `user_directory_settings`。开发阶段决策，**聊天历史与好友关系不保留**；账号、对话、文件、`folder_members` 不受影响。`downgrade` 刻意抛错——恢复 IM 是改代码，不是跑迁移。

## 四、别让它长回去

要加回任何社交原语，先回答三问：服务哪一拍 / 谁用 / 现有原语（`sharing`、`folder_members`、`users/search`、Notice）为什么盖不住。只回答「别人都有」不算。
