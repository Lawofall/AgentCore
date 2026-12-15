import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { isNativeRuntime } from "@/lib/capabilities";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import {
  type PaletteCommand,
  buildPaletteCommands,
  commandMatches,
  paletteCategoryOrder,
} from "@/lib/paletteCommands";
import {
  type AgentSummary,
  type MessageSearchHit,
  agentsApi,
} from "@/services/agents";
import { useSidebarStore } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import { Command } from "cmdk";
import { Bot, MessageSquare, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

/** Shared row styling (selected state driven by cmdk). */
const ROW_CLASS =
  "flex cursor-pointer items-center gap-3 px-4 py-2 text-foreground transition-colors data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground";

const GROUP_CLASS =
  "[&_[cmdk-group-heading]]:px-4 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground/70";

/** A rendered group: one palette category and its matching commands. */
interface CommandGroup {
  key: string;
  heading: string;
  commands: PaletteCommand[];
}

/**
 * Global command palette (Ctrl/Cmd+K) — 命令面板。
 *
 * Phase 1 拆除会话后，跨实体搜索（对话 / 消息）已无搜索对象，palette 只剩
 * **Tier 2 命令**：客户端静态注册表 + 本地子串匹配，零往返，后端不可用也能开。
 * Phase 2 建好 Agent 后在此接回实体搜索。
 *
 * cmdk 仍负责 ↑/↓/Enter 与活动项滚动（自身过滤关闭——命令已在此预过滤）。
 */
export function CommandPalette() {
  const open = useUIStore((s) => s.searchOpen);
  const close = useUIStore((s) => s.closeSearch);
  const theme = useUIStore((s) => s.theme);
  const sidebarCollapsed = useSidebarStore((s) => s.collapsed);
  const navigate = useNavigate();
  const { isNarrow } = useNarrowLayoutState();
  const forceLightTheme = isNarrow || isNativeRuntime();

  const [query, setQuery] = useState("");
  const [agentHits, setAgentHits] = useState<AgentSummary[]>([]);
  const [messageHits, setMessageHits] = useState<MessageSearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setAgentHits([]);
      setMessageHits([]);
      return;
    }
    const q = query.trim();
    if (!q) {
      setAgentHits([]);
      setMessageHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all([
        agentsApi.list(q).catch(() => ({ master_id: "", items: [] })),
        agentsApi
          .searchMessages(q, { limit: 8 })
          .catch(() => ({ query: q, items: [] })),
      ]).then(([listRes, msgRes]) => {
        if (cancelled) return;
        setAgentHits(listRes.items);
        setMessageHits(msgRes.items);
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  // Each open adopts an optional prefilled query (e.g. deep-link into the
  // palette); otherwise starts empty. Input focus is handled by onOpenAutoFocus.
  useEffect(() => {
    if (!open) return;
    const { searchInitialQuery } = useUIStore.getState();
    setQuery(searchInitialQuery);
    if (searchInitialQuery) {
      useUIStore.setState({
        searchInitialQuery: "",
      });
    }
  }, [open]);

  // Commands reflect the live UI state (toggle hints, the active theme) and are
  // filtered locally — no backend round-trip.
  const commands = useMemo(
    () =>
      buildPaletteCommands({
        navigate,
        theme,
        sidebarCollapsed,
        restrictNarrow: isNarrow,
        forceLightTheme,
      }),
    [navigate, theme, sidebarCollapsed, isNarrow, forceLightTheme],
  );

  const groups = useMemo<CommandGroup[]>(
    () =>
      paletteCategoryOrder()
        .map((cat) => ({
          key: `cmd:${cat}`,
          heading: cat,
          commands: commands.filter(
            (c) => c.category === cat && commandMatches(c, query),
          ),
        }))
        .filter((g) => g.commands.length > 0),
    [commands, query],
  );

  const runCommand = (cmd: PaletteCommand) => {
    cmd.run();
    if (!cmd.keepOpen) close();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent
        position="top"
        size="xl"
        showClose={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">命令面板</DialogTitle>
        <Command
          label="命令面板"
          shouldFilter={false}
          loop
          className="flex flex-col overflow-hidden"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Search size={16} className="shrink-0 text-muted-foreground" />
            <Command.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              placeholder="搜索 Agent、历史消息或运行命令…"
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <kbd className="shrink-0 text-xs text-muted-foreground">Esc</kbd>
          </div>

          <Command.List className="max-h-96 overflow-y-auto py-1.5">
            {agentHits.length > 0 && (
              <Command.Group heading="Agents" className={GROUP_CLASS}>
                {agentHits.map((ag) => (
                  <Command.Item
                    key={`agent:${ag.id}`}
                    value={`agent:${ag.id}`}
                    onSelect={() => {
                      navigate(ag.is_master ? "/" : `/agents/${ag.id}`);
                      close();
                    }}
                    className={ROW_CLASS}
                  >
                    {ag.is_master ? (
                      <Sparkles size={15} className="shrink-0 text-primary" />
                    ) : (
                      <Bot
                        size={15}
                        className="shrink-0 text-muted-foreground"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {ag.name}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
            {messageHits.length > 0 && (
              <Command.Group heading="历史消息" className={GROUP_CLASS}>
                {messageHits.map((hit) => (
                  <Command.Item
                    key={`msg:${hit.message_id}`}
                    value={`msg:${hit.message_id}`}
                    onSelect={() => {
                      navigate(`/agents/${hit.agent_id}`);
                      close();
                    }}
                    className={ROW_CLASS}
                  >
                    <MessageSquare
                      size={15}
                      className="shrink-0 text-muted-foreground"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs text-muted-foreground">
                        {hit.agent_name}
                      </div>
                      <div className="truncate text-sm">{hit.snippet}</div>
                    </div>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
            {groups.length === 0 &&
            agentHits.length === 0 &&
            messageHits.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                没有匹配的结果
              </div>
            ) : (
              groups.map((group) => (
                <Command.Group
                  key={group.key}
                  heading={group.heading}
                  className={GROUP_CLASS}
                >
                  {group.commands.map((cmd) => {
                    const Icon = cmd.icon;
                    return (
                      <Command.Item
                        key={cmd.id}
                        value={cmd.id}
                        onSelect={() => runCommand(cmd)}
                        className={ROW_CLASS}
                      >
                        <Icon
                          size={16}
                          className="shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {cmd.title}
                        </span>
                        {cmd.shortcut ? (
                          <kbd className="shrink-0 text-xs text-muted-foreground">
                            {cmd.shortcut}
                          </kbd>
                        ) : cmd.hint ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {cmd.hint}
                          </span>
                        ) : null}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))
            )}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
