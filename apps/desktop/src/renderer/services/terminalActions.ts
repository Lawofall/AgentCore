import type { FileSource } from "@/lib/fileSource";
import { parentDir } from "@/lib/fileSource";
import { notifyActionError } from "@/lib/toast";

export async function openFileSourceShell(
  source: FileSource,
  path = ".",
): Promise<void> {
  try {
    if (!source.openShellAtPath) {
      throw new Error("此工作区不支持在终端打开");
    }
    await source.openShellAtPath(path);
  } catch (e) {
    notifyActionError("无法打开终端", e);
  }
}

/** Open a shell at `path` (workspace-relative); files open in their parent directory. */
export async function openShellAtWorkspacePath(
  source: FileSource,
  path: string,
  isDir: boolean,
): Promise<void> {
  const target = isDir || path === "" ? path || "." : parentDir(path);
  await openFileSourceShell(source, target);
}
