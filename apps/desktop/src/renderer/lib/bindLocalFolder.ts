import { hasLocalFiles } from "@/lib/capabilities";
import type { AddRootResult, FsRoot } from "@shared/ipc-contract";
import { toast } from "sonner";

/**
 * Fixed local-picker failure kinds (B4 / aa51904b).
 * Cancel is silent — never show a card or 「已触发请选择」空转.
 */
export type LocalPickerFailureKind =
  | "dialog_failed"
  | "unauthorized"
  | "unavailable"
  | "error";

export type LocalPickerFailureCopy = {
  title: string;
  detail: string;
};

const LOCAL_PICKER_FAILURE_COPY: Record<
  LocalPickerFailureKind,
  LocalPickerFailureCopy
> = {
  dialog_failed: {
    title: "未弹出文件夹选择器",
    detail:
      "系统未能打开目录选择对话框。请确认窗口在前台后重试；不要连续空点「请选择」。",
  },
  unauthorized: {
    title: "未能授权本机目录",
    detail:
      "所选路径无法访问或未能登记为授权根。请换一个可访问的文件夹后重试。",
  },
  unavailable: {
    title: "本机目录仅桌面端可用",
    detail: "请在桌面客户端中打开本对话后再选择本机文件夹。",
  },
  error: {
    title: "本机目录操作失败",
    detail: "请重试；若反复失败，换一个文件夹或重启客户端。",
  },
};

export function localPickerFailureCopy(
  kind: LocalPickerFailureKind,
  message?: string,
): LocalPickerFailureCopy {
  const base = LOCAL_PICKER_FAILURE_COPY[kind];
  if (kind === "error" && message?.trim()) {
    return { title: base.title, detail: message.trim() };
  }
  if (
    (kind === "dialog_failed" || kind === "unauthorized") &&
    message?.trim()
  ) {
    return { title: base.title, detail: message.trim() };
  }
  return base;
}

export function isLocalPickerFailureKind(
  reason: string,
): reason is LocalPickerFailureKind {
  return (
    reason === "dialog_failed" ||
    reason === "unauthorized" ||
    reason === "unavailable" ||
    reason === "error"
  );
}

/** Toast for chip / palette paths (Ask 卡内另渲染固定结构化卡). */
export function notifyLocalPickerFailure(
  kind: LocalPickerFailureKind,
  message?: string,
): void {
  const { title, detail } = localPickerFailureCopy(kind, message);
  toast.error(title, { description: detail });
}

export type PickLocalFolderRootResult =
  | { ok: true; root: FsRoot }
  | { ok: false; reason: "cancelled" }
  | {
      ok: false;
      reason: LocalPickerFailureKind;
      message: string;
    };

function mapAddRootFailure(
  picked: Extract<AddRootResult, { ok: false }>,
): PickLocalFolderRootResult {
  if (picked.reason === "cancelled") {
    return { ok: false, reason: "cancelled" };
  }
  return {
    ok: false,
    reason: picked.reason,
    message: picked.message,
  };
}

/** Draft-only: authorize a folder without binding (no conversation yet). */
export async function pickLocalFolderRoot(): Promise<PickLocalFolderRootResult> {
  if (!hasLocalFiles() || !window.fsApi) {
    return {
      ok: false,
      reason: "unavailable",
      message: localPickerFailureCopy("unavailable").detail,
    };
  }
  try {
    const picked = await window.fsApi.addRoot();
    if (!picked.ok) return mapAddRootFailure(picked);
    return { ok: true, root: picked.root };
  } catch (e) {
    return {
      ok: false,
      reason: "error",
      message: e instanceof Error ? e.message : "选择本机目录失败，请重试",
    };
  }
}
