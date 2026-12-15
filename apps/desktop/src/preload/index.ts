import {
  BROWSER_CHANNELS,
  type BrowserApi,
  type BrowserNavState,
  type BrowserOpenTabRequest,
} from "@shared/browser-contract";
import {
  DEVICE_IDENTITY_CHANNELS,
  type DeviceIdentityApi,
} from "@shared/device-identity-contract";
import { HOST_CHANNELS, type HostApi } from "@shared/host-contract";
import {
  type ExecOutputEvent,
  FS_CHANNELS,
  type FsApi,
  type FsChangedEvent,
  type FsResult,
  type StageAttachmentDest,
  type StagedAttachment,
} from "@shared/ipc-contract";
import {
  LOCAL_STORE_CHANNELS,
  type LocalStoreApi,
  type LocalStoreConversationPayload,
  type LocalStorePutShellMeta,
} from "@shared/local-store-contract";
import { LOG_CHANNELS, type LogApi } from "@shared/log-contract";
import { MCP_CHANNELS, type McpApi } from "@shared/mcp-contract";
import {
  NOTIFICATION_CHANNELS,
  type NotificationApi,
  type ShellPresenceSnapshot,
} from "@shared/notification-contract";
import {
  AUTH_BRIDGE_CHANNELS,
  type AuthBridgeApi,
} from "@shared/auth-bridge-contract";
import {
  PROCESS_CHANNELS,
  type ProcessApi,
  type ProcessEventPush,
} from "@shared/process-contract";
import {
  PTY_CHANNELS,
  type PtyApi,
  type PtyEventPush,
} from "@shared/pty-contract";
import { TERMINAL_CHANNELS, type TerminalApi } from "@shared/terminal-contract";
import {
  UPDATER_CHANNELS,
  type UpdaterApi,
  type UpdaterStatus,
} from "@shared/updater-contract";
import { WINDOW_CHANNELS, type WindowApi } from "@shared/window-contract";
import { contextBridge, ipcRenderer, webUtils } from "electron";

const deviceIdentityApi: DeviceIdentityApi = {
  getDeviceId: () => ipcRenderer.invoke(DEVICE_IDENTITY_CHANNELS.getDeviceId),
};

const fsApi: FsApi = {
  addRoot: () => ipcRenderer.invoke(FS_CHANNELS.addRoot),
  relocateRoot: (rootId) =>
    ipcRenderer.invoke(FS_CHANNELS.relocateRoot, { rootId }),
  ensureDefaultRoot: () => ipcRenderer.invoke(FS_CHANNELS.ensureDefaultRoot),
  checkoutArchive: (archiveBase64) =>
    ipcRenderer.invoke(FS_CHANNELS.checkoutArchive, { archiveBase64 }),
  saveFile: (suggestedName, bytes) =>
    ipcRenderer.invoke(FS_CHANNELS.saveFile, { suggestedName, bytes }),
  openTempFile: (suggestedName, bytes) =>
    ipcRenderer.invoke(FS_CHANNELS.openTempFile, { suggestedName, bytes }),
  previewArchive: (archiveBase64, openRelPath) =>
    ipcRenderer.invoke(FS_CHANNELS.previewArchive, {
      archiveBase64,
      openRelPath,
    }),
  listRoots: () => ipcRenderer.invoke(FS_CHANNELS.listRoots),
  removeRoot: (rootId) =>
    ipcRenderer.invoke(FS_CHANNELS.removeRoot, { rootId }),
  grantSessionReadonlyRoot: (params) =>
    ipcRenderer.invoke(FS_CHANNELS.grantSessionReadonlyRoot, {
      conversationId: params.conversationId,
      mode: params.mode ?? "readonly",
      ...(params.path ? { path: params.path } : {}),
      ...(params.wellKnown ? { wellKnown: params.wellKnown } : {}),
      ...(params.targetName ? { targetName: params.targetName } : {}),
      ...(params.rootId ? { rootId: params.rootId } : {}),
      ...(params.boundary ? { boundary: params.boundary } : {}),
    }),
  listSessionReadonlyRoots: (conversationId) =>
    ipcRenderer.invoke(FS_CHANNELS.listSessionReadonlyRoots, {
      conversationId,
    }),
  revokeSessionReadonlyRoot: (conversationId, rootId) =>
    ipcRenderer.invoke(FS_CHANNELS.revokeSessionReadonlyRoot, {
      conversationId,
      rootId,
    }),
  clearSessionReadonlyRoots: (conversationId) =>
    ipcRenderer.invoke(FS_CHANNELS.clearSessionReadonlyRoots, {
      conversationId,
    }),
  adoptSessionRootAlias: (conversationId, rootId, alias, workingRoot) =>
    ipcRenderer.invoke(FS_CHANNELS.adoptSessionRootAlias, {
      conversationId,
      rootId,
      alias,
      workingRoot: workingRoot === true,
    }),
  listDir: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.listDir, { rootId, relPath }),
  listFiles: (rootId, opts) =>
    ipcRenderer.invoke(FS_CHANNELS.listFiles, {
      rootId,
      ...(opts?.order ? { order: opts.order } : {}),
    }),
  readFile: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.readFile, { rootId, relPath }),
  readTextFile: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.readTextFile, { rootId, relPath }),
  writeFile: (rootId, relPath, input) =>
    ipcRenderer.invoke(FS_CHANNELS.writeFile, { rootId, relPath, input }),
  rename: (rootId, relPath, newName) =>
    ipcRenderer.invoke(FS_CHANNELS.rename, { rootId, relPath, newName }),
  move: (rootId, srcRelPath, destRelPath) =>
    ipcRenderer.invoke(FS_CHANNELS.move, { rootId, srcRelPath, destRelPath }),
  copy: (rootId, srcRelPath, destRelPath) =>
    ipcRenderer.invoke(FS_CHANNELS.copy, { rootId, srcRelPath, destRelPath }),
  create: (rootId, relPath, kind) =>
    ipcRenderer.invoke(FS_CHANNELS.create, { rootId, relPath, kind }),
  delete: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.delete, { rootId, relPath }),
  watch: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.watch, { rootId, relPath }),
  unwatch: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.unwatch, { rootId, relPath }),
  onChanged: (cb) => {
    const listener = (_e: unknown, payload: FsChangedEvent) => cb(payload);
    ipcRenderer.on(FS_CHANNELS.changed, listener);
    return () => ipcRenderer.removeListener(FS_CHANNELS.changed, listener);
  },
  onExecuteOutput: (cb) => {
    const listener = (_e: unknown, payload: ExecOutputEvent) => cb(payload);
    ipcRenderer.on(FS_CHANNELS.executeOutput, listener);
    return () =>
      ipcRenderer.removeListener(FS_CHANNELS.executeOutput, listener);
  },
  workspaceOp: (rootId, op, args, timeoutMs, correlation) =>
    ipcRenderer.invoke(FS_CHANNELS.workspaceOp, {
      rootId,
      op,
      args,
      ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
      ...(correlation?.conversationId
        ? { conversationId: correlation.conversationId }
        : {}),
      ...(correlation?.requestId ? { requestId: correlation.requestId } : {}),
    }),
  grantSessionRun: () => ipcRenderer.invoke(FS_CHANNELS.grantSessionRun),
  reveal: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.reveal, { rootId, relPath }),
  openPath: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.openPath, { rootId, relPath }),
  trashPath: (rootId, relPath) =>
    ipcRenderer.invoke(FS_CHANNELS.trashPath, { rootId, relPath }),
  listWorkspaceTrash: (rootId) =>
    ipcRenderer.invoke(FS_CHANNELS.listWorkspaceTrash, { rootId }),
  restoreWorkspaceTrash: (rootId, entryId) =>
    ipcRenderer.invoke(FS_CHANNELS.restoreWorkspaceTrash, { rootId, entryId }),
  pickAndStageAttachment: (dest) =>
    ipcRenderer.invoke(FS_CHANNELS.pickAndStageAttachment, { dest }),
  stageFromRoot: (rootId, relPath, dest) =>
    ipcRenderer.invoke(FS_CHANNELS.stageFromRoot, { rootId, relPath, dest }),
  stageDroppedFile: async (file, dest) => {
    let absPath = "";
    try {
      absPath = webUtils.getPathForFile(file);
    } catch {
      absPath = "";
    }
    if (absPath) {
      return ipcRenderer.invoke(FS_CHANNELS.stageFromAbsPath, {
        absPath,
        dest,
      }) as Promise<FsResult<StagedAttachment>>;
    }
    // 剪贴板截图等：File 无盘路径（Electron getPathForFile → ""）。按字节驻留。
    const maxBytes = 50 * 1024 * 1024;
    if (typeof file.size === "number" && file.size > maxBytes) {
      return {
        ok: false as const,
        reason: `文件超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`,
        code: "invalid" as const,
      } satisfies FsResult<StagedAttachment>;
    }
    try {
      const buf = await file.arrayBuffer();
      return (await ipcRenderer.invoke(FS_CHANNELS.stageFromBytes, {
        name: file.name || "attachment",
        bytes: new Uint8Array(buf),
        mime: file.type || undefined,
        dest,
      })) as FsResult<StagedAttachment>;
    } catch {
      return {
        ok: false as const,
        reason: "无法读取该文件，请改用回形针选择",
        code: "invalid" as const,
      } satisfies FsResult<StagedAttachment>;
    }
  },
  finalizeStagedAttachment: (stagingId, dest: StageAttachmentDest) =>
    ipcRenderer.invoke(FS_CHANNELS.finalizeStagedAttachment, {
      stagingId,
      dest,
    }),
  consumeStagedBytes: (stagingId) =>
    ipcRenderer.invoke(FS_CHANNELS.consumeStagedBytes, { stagingId }),
  sweepStagingOrphans: (liveStagingIds) =>
    ipcRenderer.invoke(FS_CHANNELS.sweepStagingOrphans, { liveStagingIds }),
};

const localStoreApi: LocalStoreApi = {
  hasCache: () => ipcRenderer.invoke(LOCAL_STORE_CHANNELS.hasCache),
  getSnapshot: () => ipcRenderer.invoke(LOCAL_STORE_CHANNELS.getSnapshot),
  getConversation: (id: string) =>
    ipcRenderer.invoke(LOCAL_STORE_CHANNELS.getConversation, id),
  putOpenedConversation: (payload: LocalStoreConversationPayload) =>
    ipcRenderer.invoke(LOCAL_STORE_CHANNELS.putOpenedConversation, payload),
  putShellMeta: (meta: LocalStorePutShellMeta) =>
    ipcRenderer.invoke(LOCAL_STORE_CHANNELS.putShellMeta, meta),
  clear: () => ipcRenderer.invoke(LOCAL_STORE_CHANNELS.clear),
};

const authBridgeApi: AuthBridgeApi = {
  authRefresh: () => ipcRenderer.invoke(AUTH_BRIDGE_CHANNELS.authRefresh),
  persistAuthCookies: () =>
    ipcRenderer.invoke(AUTH_BRIDGE_CHANNELS.persistAuthCookies),
};

const updaterApi: UpdaterApi = {
  configure: (apiBaseUrl) =>
    ipcRenderer.invoke(UPDATER_CHANNELS.configure, apiBaseUrl),
  check: () => ipcRenderer.invoke(UPDATER_CHANNELS.check),
  download: () => ipcRenderer.invoke(UPDATER_CHANNELS.download),
  openInstaller: () => ipcRenderer.invoke(UPDATER_CHANNELS.openInstaller),
  getStatus: () => ipcRenderer.invoke(UPDATER_CHANNELS.getStatus),
  onStatus: (cb) => {
    const listener = (_e: unknown, payload: UpdaterStatus) => cb(payload);
    ipcRenderer.on(UPDATER_CHANNELS.status, listener);
    return () => ipcRenderer.removeListener(UPDATER_CHANNELS.status, listener);
  },
};

const logApi: LogApi = {
  write: (entry) => ipcRenderer.send(LOG_CHANNELS.write, entry),
  readTail: (conversationId) =>
    ipcRenderer.invoke(LOG_CHANNELS.readTail, conversationId),
};

const terminalApi: TerminalApi = {
  runBash: (input) => ipcRenderer.invoke(TERMINAL_CHANNELS.runBash, input),
  openShellAtRoot: (rootId, subpath) =>
    ipcRenderer.invoke(TERMINAL_CHANNELS.openShellAtRoot, rootId, subpath),
};

const processApi: ProcessApi = {
  list: (req) => ipcRenderer.invoke(PROCESS_CHANNELS.list, req),
  stop: (req) => ipcRenderer.invoke(PROCESS_CHANNELS.stop, req),
  read: (req) => ipcRenderer.invoke(PROCESS_CHANNELS.read, req),
  killConversation: (req) =>
    ipcRenderer.invoke(PROCESS_CHANNELS.killConversation, req),
  onEvent: (cb) => {
    const listener = (_e: unknown, payload: ProcessEventPush) => cb(payload);
    ipcRenderer.on(PROCESS_CHANNELS.event, listener);
    return () => ipcRenderer.removeListener(PROCESS_CHANNELS.event, listener);
  },
};

const ptyApi: PtyApi = {
  spawn: (req) => ipcRenderer.invoke(PTY_CHANNELS.spawn, req),
  input: (req) => ipcRenderer.invoke(PTY_CHANNELS.input, req),
  resize: (req) => ipcRenderer.invoke(PTY_CHANNELS.resize, req),
  kill: (req) => ipcRenderer.invoke(PTY_CHANNELS.kill, req),
  list: (req) => ipcRenderer.invoke(PTY_CHANNELS.list, req),
  read: (req) => ipcRenderer.invoke(PTY_CHANNELS.read, req),
  killConversation: (req) =>
    ipcRenderer.invoke(PTY_CHANNELS.killConversation, req),
  onEvent: (cb) => {
    const listener = (_e: unknown, payload: PtyEventPush) => cb(payload);
    ipcRenderer.on(PTY_CHANNELS.event, listener);
    return () => ipcRenderer.removeListener(PTY_CHANNELS.event, listener);
  },
};

const notificationApi: NotificationApi = {
  show: (input) => ipcRenderer.invoke(NOTIFICATION_CHANNELS.show, input),
  onClicked: (cb) => {
    const listener = (_e: unknown, payload: { conversationId?: string }) =>
      cb(payload);
    ipcRenderer.on(NOTIFICATION_CHANNELS.clicked, listener);
    return () =>
      ipcRenderer.removeListener(NOTIFICATION_CHANNELS.clicked, listener);
  },
  getPresence: () => ipcRenderer.invoke(NOTIFICATION_CHANNELS.presenceGet),
  onPresenceChanged: (cb) => {
    const listener = (_e: unknown, payload: ShellPresenceSnapshot) =>
      cb(payload);
    ipcRenderer.on(NOTIFICATION_CHANNELS.presenceChanged, listener);
    return () =>
      ipcRenderer.removeListener(
        NOTIFICATION_CHANNELS.presenceChanged,
        listener,
      );
  },
};

const hostApi: HostApi = {
  runOp: (input) => ipcRenderer.invoke(HOST_CHANNELS.runOp, input),
};

const mcpApi: McpApi = {
  runOp: (input) => ipcRenderer.invoke(MCP_CHANNELS.runOp, input),
  listServers: () => ipcRenderer.invoke(MCP_CHANNELS.listServers),
  upsertServer: (server) =>
    ipcRenderer.invoke(MCP_CHANNELS.upsertServer, server),
  removeServer: (id) => ipcRenderer.invoke(MCP_CHANNELS.removeServer, id),
  setServerEnabled: (id, enabled) =>
    ipcRenderer.invoke(MCP_CHANNELS.setServerEnabled, id, enabled),
  setRunIds: (ids) => ipcRenderer.invoke(MCP_CHANNELS.setRunIds, ids),
  testServer: (id) => ipcRenderer.invoke(MCP_CHANNELS.testServer, id),
};

const browserApi: BrowserApi = {
  show: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.show, input),
  setBounds: (bounds) => ipcRenderer.send(BROWSER_CHANNELS.setBounds, bounds),
  hide: () => ipcRenderer.invoke(BROWSER_CHANNELS.hide),
  navigate: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.navigate, input),
  openWorkspaceHtml: (input) =>
    ipcRenderer.invoke(BROWSER_CHANNELS.openWorkspaceHtml, input),
  reload: (pageId) => ipcRenderer.send(BROWSER_CHANNELS.reload, { pageId }),
  back: (pageId) => ipcRenderer.send(BROWSER_CHANNELS.back, { pageId }),
  forward: (pageId) => ipcRenderer.send(BROWSER_CHANNELS.forward, { pageId }),
  close: (pageId) => ipcRenderer.send(BROWSER_CHANNELS.close, { pageId }),
  closeConversation: (input) =>
    ipcRenderer.invoke(BROWSER_CHANNELS.closeConversation, input),
  openExternal: (input) =>
    ipcRenderer.invoke(BROWSER_CHANNELS.openExternal, input),
  onNavState: (cb) => {
    const listener = (_e: unknown, payload: BrowserNavState) => cb(payload);
    ipcRenderer.on(BROWSER_CHANNELS.navState, listener);
    return () =>
      ipcRenderer.removeListener(BROWSER_CHANNELS.navState, listener);
  },
  onOpenTab: (cb) => {
    const listener = (_e: unknown, payload: BrowserOpenTabRequest) =>
      cb(payload);
    ipcRenderer.on(BROWSER_CHANNELS.openTab, listener);
    return () => ipcRenderer.removeListener(BROWSER_CHANNELS.openTab, listener);
  },
};

const windowApi: WindowApi = {
  minimize: () => ipcRenderer.send(WINDOW_CHANNELS.minimize),
  maximize: () => ipcRenderer.send(WINDOW_CHANNELS.maximize),
  close: () => ipcRenderer.send(WINDOW_CHANNELS.close),
  setThemeSource: (theme) =>
    ipcRenderer.send(WINDOW_CHANNELS.setThemeSource, theme),
};

if (!process.contextIsolated) {
  throw new Error(
    "preload requires contextIsolation; refusing to mount APIs on window",
  );
}

try {
  contextBridge.exposeInMainWorld("deviceIdentityApi", deviceIdentityApi);
  contextBridge.exposeInMainWorld("fsApi", fsApi);
  contextBridge.exposeInMainWorld("authBridge", authBridgeApi);
  contextBridge.exposeInMainWorld("localStoreApi", localStoreApi);
  contextBridge.exposeInMainWorld("updaterApi", updaterApi);
  contextBridge.exposeInMainWorld("logApi", logApi);
  contextBridge.exposeInMainWorld("terminalApi", terminalApi);
  contextBridge.exposeInMainWorld("processApi", processApi);
  contextBridge.exposeInMainWorld("ptyApi", ptyApi);
  contextBridge.exposeInMainWorld("notificationApi", notificationApi);
  contextBridge.exposeInMainWorld("hostApi", hostApi);
  contextBridge.exposeInMainWorld("mcpApi", mcpApi);
  contextBridge.exposeInMainWorld("browserApi", browserApi);
  contextBridge.exposeInMainWorld("windowApi", windowApi);
} catch (error) {
  console.error(error);
}
