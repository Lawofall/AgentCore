import { notifyActionError, notifyError } from "@/lib/toast";
import type { TerminalRunResult } from "@shared/terminal-contract";

/** Surface `terminalApi` outcomes — cancel is silent, failure is error. */
export function handleTerminalResult(result: TerminalRunResult): void {
  if (result.ok) return;
  if (result.reason === "已取消") {
    return;
  }
  notifyError(result.reason);
}

/**
 * 用户直触 bash：代码块上的「在终端运行」。点击本身即人工确认，故不再走
 * 回合内的 RunConfirm（那个挂起/确认链随旧对话层一起拆了，Phase 3 的重写
 * 会把它挂到新的 agent 回合上）。
 */
export async function runTerminalBash(command: string): Promise<void> {
  const api = window.terminalApi;
  if (!api?.runBash) {
    notifyError("终端不可用（非桌面环境）");
    return;
  }
  try {
    const result = await api.runBash({ command, rendererConfirmed: true });
    handleTerminalResult(result);
  } catch (e) {
    notifyActionError("无法在终端运行", e);
  }
}
