import { SettingsStack } from "@/components/settings";
import { Button, PageHeader, Textarea } from "@/components/ui";
import { Switch } from "@/components/ui/Switch";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAssemblyPlugController } from "@/lib/assemblyMcp";
import { type ImportedMcpServer, parseMcpImportJson } from "@/lib/mcpImport";
import { cn } from "@/lib/utils";
import {
  ConnectorInspector,
  ConnectorStatusBadge,
  NEW_CONNECTOR_ID,
  connectorCatalogId,
  useMcpConnectors,
} from "@/pages/more/mcp/ConnectorsPage";
import { ApiError } from "@/services/api";
import { createMcpServer } from "@/services/mcpServers";
import type { McpServerListItem } from "@shared/mcp-contract";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

/** 设置页 MCP 服务路由：账号级注册与启停，具体挂载范围可在各 Agent 配置中自定义。 */
export function McpSettings() {
  const plugs = useAssemblyPlugController();
  return (
    <McpPage
      headerVariant="page"
      plugEnabled={(id) => plugs.enabledIds.has(id)}
      onPlugToggle={plugs.locked ? undefined : plugs.toggle}
    />
  );
}

/** Standalone MCP route alias. */
export function McpRoute() {
  const plugs = useAssemblyPlugController();
  return (
    <McpPage
      plugEnabled={(id) => plugs.enabledIds.has(id)}
      onPlugToggle={plugs.locked ? undefined : plugs.toggle}
    />
  );
}

/**
 * MCP 栏：本机 stdio 与账号远程 HTTP 合并单列平面列表（告别多列货架卡片）。
 */
export function McpPage({
  headerVariant = "section",
  plugEnabled,
  onPlugToggle,
}: {
  headerVariant?: "page" | "section";
  plugEnabled?: (serverId: string) => boolean;
  onPlugToggle?: (serverId: string, enabled: boolean) => Promise<void>;
}) {
  const mcp = useMcpConnectors();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importNote, setImportNote] = useState<string | null>(null);
  const [importSeed, setImportSeed] = useState<ImportedMcpServer | null>(null);

  const hits = mcp.servers;
  const creating = openId === NEW_CONNECTOR_ID;
  const editing = creating
    ? null
    : (mcp.servers.find((server) => connectorCatalogId(server.id) === openId) ??
      null);
  const dialogOpen = creating || editing != null;

  const closeDialog = () => {
    setOpenId(null);
    setImportSeed(null);
  };

  const applyImport = async () => {
    const parsed = parseMcpImportJson(importText);
    if (parsed.errors.length && parsed.servers.length === 0) {
      setImportNote(parsed.errors.join("；"));
      return;
    }
    if (parsed.servers.length === 1) {
      setImportSeed(parsed.servers[0]);
      setImportOpen(false);
      setImportText("");
      setImportNote(null);
      setOpenId(NEW_CONNECTOR_ID);
      return;
    }
    const notes: string[] = [...parsed.errors];
    let saved = 0;
    let skippedStdio = 0;
    for (const item of parsed.servers) {
      if (item.transport === "http") {
        try {
          await createMcpServer({
            name: item.name,
            url: item.url,
            bearer: item.bearer ?? null,
          });
          saved += 1;
        } catch (err) {
          const message =
            err instanceof ApiError && err.serverMessage
              ? err.serverMessage
              : item.name;
          notes.push(`${item.name}: ${message}`);
        }
        continue;
      }
      if (!mcp.api?.upsertServer) {
        skippedStdio += 1;
        continue;
      }
      const res = await mcp.api.upsertServer({
        id: crypto.randomUUID(),
        name: item.name,
        enabled: true,
        command: item.command,
        args: item.args,
        env: item.env,
        transport: "stdio",
      });
      if (!res.ok) notes.push(`${item.name}: ${res.error.detail}`);
      else saved += 1;
    }
    if (skippedStdio) notes.push(`跳过 ${skippedStdio} 条本机命令（仅桌面）`);
    await mcp.reload();
    if (saved > 0 && notes.length === 0) {
      setImportOpen(false);
      setImportText("");
      setImportNote(null);
      return;
    }
    setImportNote(
      saved > 0
        ? `已添加 ${saved} 条。${notes.join("；")}`
        : notes.join("；") || "没有可导入的插头",
    );
  };

  const actions = (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setImportNote(null);
          setImportOpen(true);
        }}
      >
        从 JSON 导入
      </Button>
      <Button
        size="sm"
        onClick={() => {
          setImportSeed(null);
          setOpenId(NEW_CONNECTOR_ID);
        }}
      >
        添加 MCP
      </Button>
    </div>
  );

  const body = (
    <McpBody
      loaded={mcp.loaded}
      error={mcp.error}
      hits={hits}
      selectedId={openId}
      onOpen={(id) => setOpenId(id)}
      plugEnabled={plugEnabled}
      onPlugToggle={onPlugToggle}
    />
  );

  return (
    <div className="w-full" data-testid="mcp-page">
      {headerVariant === "page" ? (
        <>
          <PageHeader title="MCP 服务" action={actions} />
          <SettingsStack>{body}</SettingsStack>
        </>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="min-w-0 text-xs font-medium text-muted-foreground">
              MCP
            </h2>
            {actions}
          </div>
          {body}
        </>
      )}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogContent
          size="lg"
          className="flex max-h-[min(80vh,36rem)] flex-col"
          data-testid="mcp-dialog"
        >
          <DialogHeader className="shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{creating ? "新建 MCP" : "编辑 MCP"}</DialogTitle>
              {editing ? (
                <ConnectorStatusBadge
                  server={
                    plugEnabled
                      ? { ...editing, enabled: plugEnabled(editing.id) }
                      : editing
                  }
                />
              ) : null}
            </div>
            <DialogDescription className="sr-only">
              {creating ? "新建 MCP" : (editing?.name ?? "编辑 MCP")}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex min-h-0 flex-1 flex-col pb-5">
            {dialogOpen ? (
              <ConnectorInspector
                key={openId ?? NEW_CONNECTOR_ID}
                server={editing}
                seed={creating ? importSeed : null}
                api={mcp.api}
                busyId={busyId}
                onBusy={setBusyId}
                onCloseNew={closeDialog}
                onSaved={mcp.reload}
                hideChrome
                assemblyEnabled={
                  editing && plugEnabled ? plugEnabled(editing.id) : undefined
                }
                onAssemblyToggle={
                  editing && onPlugToggle
                    ? (enabled) => onPlugToggle(editing.id, enabled)
                    : undefined
                }
              />
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          if (!open) {
            setImportOpen(false);
            setImportNote(null);
          }
        }}
      >
        <DialogContent
          size="lg"
          className="flex flex-col"
          data-testid="mcp-import-dialog"
        >
          <DialogHeader>
            <DialogTitle>从 JSON 导入</DialogTitle>
            <DialogDescription>
              粘贴 Cursor / Claude 的 mcpServers 或 VS Code 的
              servers。只填表，不读仓库文件。
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3 pb-5">
            {importNote ? (
              <p className="text-xs text-destructive" role="alert">
                {importNote}
              </p>
            ) : null}
            <Textarea
              aria-label="MCP JSON"
              rows={10}
              className="font-mono text-xs"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='{"mcpServers":{"linear":{"url":"https://mcp.linear.app/mcp"}}}'
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setImportOpen(false);
                  setImportNote(null);
                }}
              >
                取消
              </Button>
              <Button size="sm" onClick={() => void applyImport()}>
                导入
              </Button>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function McpBody({
  loaded,
  error,
  hits,
  selectedId,
  onOpen,
  plugEnabled,
  onPlugToggle,
}: {
  loaded: boolean;
  error: string | null;
  hits: McpServerListItem[];
  selectedId: string | null;
  onOpen: (id: string) => void;
  plugEnabled?: (serverId: string) => boolean;
  onPlugToggle?: (serverId: string, enabled: boolean) => Promise<void>;
}) {
  if (!loaded) return null;
  if (error) {
    return (
      <p className="text-sm text-muted-foreground" role="alert">
        {error}
      </p>
    );
  }
  if (hits.length === 0) {
    return (
      <div className="flex min-h-[4.5rem] items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
        还没有 MCP。
      </div>
    );
  }
  return (
    <div
      className="divide-y divide-border border-t border-border"
      data-testid="mcp-list"
    >
      {hits.map((server) => {
        const id = connectorCatalogId(server.id);
        const shown = plugEnabled
          ? { ...server, enabled: plugEnabled(server.id) }
          : server;
        const selected = selectedId === id;
        return (
          <div
            key={id}
            className={cn(
              "flex items-center gap-3 py-3 transition-colors",
              selected && "-mx-2 rounded-lg bg-accent/50 px-2",
            )}
          >
            <button
              type="button"
              aria-label={server.name}
              onClick={() => onOpen(id)}
              className="group flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm text-foreground group-hover:text-primary">
                    {server.name}
                  </span>
                </div>
                {server.runtimeError ? (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {server.runtimeError}
                  </p>
                ) : null}
              </div>
              <ChevronRight
                size={15}
                className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                aria-hidden
              />
            </button>
            <div className="flex shrink-0 items-center gap-2.5">
              <ConnectorStatusBadge server={shown} />
              {onPlugToggle ? (
                <Switch
                  checked={shown.enabled}
                  label={`启用${shown.name}`}
                  onCheckedChange={(on) => void onPlugToggle(server.id, on)}
                />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
