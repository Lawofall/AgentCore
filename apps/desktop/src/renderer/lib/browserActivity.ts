/**
 * 「本会话曾用过浏览器」= 右坞「浏览器」tab 的**存在性判定**（纯派生，指针非副本）。
 *
 * 右坞「浏览器」tab 走**条件常驻**（同「终端」tab 先例，见 `shouldShowTerminalTab`）：本会话
 * 出现过 `browser` / 历史 `browser_*` 工具调用 → tab 常驻整个会话，而不是「有直播目标才出现、
 * 用完即消失」。
 *
 * 判定只看 assistant `message.process` 里 `kind==="tool"` 且 `isBrowserTool(tool_name)`——
 * 单 Agent 回合的全部工具步都在这里（历史回放仍认 `browser_*`）。
 *
 * 本地模式：sidecar 在 DesktopBrowserBridge 健康时装配 `browser`
 * （`browser_execution_enabled_for`：local + `AGENTCORE_BROWSER_BRIDGE_*` 探活）；
 * Bridge 未注入/不健康则不挂工具。
 */

import type { Message } from "@/stores/conversation/types";

/** 是否 L3 浏览器工具。单源：精确名 `browser` + 历史 `browser_*` 回放。勿另写一份前缀比较。 */
export function isBrowserTool(name: string): boolean {
  return name === "browser" || name.startsWith("browser_");
}

/**
 * 本会话是否**曾有**浏览器活动（→ 右坞「浏览器」tab 是否显示）。
 *
 * 返回布尔 → 流式 token 期间不触发右坞重渲染（见 SidePanel 的收窄订阅纪律）。
 */
export function conversationHasBrowserActivity(messages: Message[]): boolean {
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    if (
      msg.process?.some((s) => s.kind === "tool" && isBrowserTool(s.tool_name))
    ) {
      return true;
    }
  }
  return false;
}
