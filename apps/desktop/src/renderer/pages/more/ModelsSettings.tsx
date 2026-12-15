import { modelConfigApiErrorMessage } from "@/components/llm/ModelKeyForm";
import { ToolsCapabilityBadge } from "@/components/llm/ToolsCapabilityBadge";
import {
  SettingRow,
  SettingsAsync,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import {
  Button,
  IconButton,
  Input,
  PageHeader,
  SearchField,
  Select,
} from "@/components/ui";
import { Switch } from "@/components/ui/Switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useLlmProviders } from "@/hooks/useLlmProviders";
import { useModels } from "@/hooks/useModels";
import {
  buildDefaultProviderGroups,
  encodePointer,
  isPlatformGroupId,
  unavailableReasonCopy,
} from "@/lib/llmDefaults";
import {
  type SettingsChannelGroup,
  type SettingsChannelRow,
  clusterSettingsRows,
  optionMatchesQuery,
  settingsChannelGroups,
  settingsChannelStartsCollapsed,
} from "@/lib/modelPicker";
import { modelKeys } from "@/lib/queryKeys";
import { notifyError, notifySuccess } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { type MasterModelSlot, agentsApi } from "@/services/agents";
import type { LlmProviderView } from "@/services/llmProviders";
import {
  type ModelCatalog,
  catalogEnabledRefs,
  putModelDisplayName,
  putPickerVisibility,
} from "@/services/models";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CustomModelIdField } from "./ProfileModelSelect";
import {
  ProviderIssue,
  ProviderMenu,
  ProviderStatus,
  useProviderControls,
} from "./ProviderControls";

/** 设置只修改输入框的候选名单，连接状态与模型可用性分别展示。 */
export function ModelsSettings() {
  const client = useQueryClient();
  const providersQuery = useLlmProviders();
  const catalogQuery = useModels();
  const [query, setQuery] = useState("");
  const [visibility, setVisibility] = useState("all");
  const [pending, setPending] = useState(false);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [revealId, setRevealId] = useState<string>();
  const revealTarget = useRef<HTMLDivElement>(null);
  const [defaultSlot, setDefaultSlot] = useState<MasterModelSlot | null>(null);
  const [masterSlot, setMasterSlot] = useState<MasterModelSlot | null>(null);
  const [savingModelSlot, setSavingModelSlot] = useState(false);

  useEffect(() => {
    let alive = true;
    void agentsApi
      .getSettings()
      .then((res) => {
        if (!alive) return;
        setDefaultSlot(res.default_model);
        setMasterSlot(res.master_model);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const clearFilters = () => {
    setQuery("");
    setVisibility("all");
  };
  const reveal = (id: string) => {
    clearFilters();
    setOpened((prev) => ({ ...prev, [id]: true }));
    setRevealId(id);
  };
  const controls = useProviderControls(providersQuery.data, reveal);
  const providers = providersQuery.data?.providers;
  const catalog = catalogQuery.data;
  useEffect(() => {
    if (revealId && revealTarget.current) {
      revealTarget.current.scrollIntoView?.({ block: "start" });
      setRevealId(undefined);
    }
  }, [revealId, providers]);

  const inventory = useMemo(
    () =>
      settingsChannelGroups(
        buildDefaultProviderGroups(providers ?? [], catalog),
        catalog?.hidden_refs,
        catalogEnabledRefs(catalog),
      ),
    [providers, catalog],
  );
  const q = query.trim().toLowerCase();
  const filtered = Boolean(q) || visibility !== "all";
  const sections = inventory.flatMap((section) => {
    const { group, rows } = section;
    const source = isPlatformGroupId(group.providerId)
      ? "平台模型"
      : group.providerLabel;
    const matches = filtered
      ? rows.filter(
          ({ option, hidden }) =>
            (visibility === "all" || hidden === (visibility === "hidden")) &&
            (!q || optionMatchesQuery(option, q, source)),
        )
      : rows;
    const emptyProvider =
      !rows.length && visibility === "all" && source.toLowerCase().includes(q);
    return matches.length || emptyProvider ? [{ section, matches }] : [];
  });
  const visibleCount = inventory.reduce(
    (count, { rows }) => count + rows.filter((row) => !row.hidden).length,
    0,
  );

  // 接入不依赖模型目录。目录请求失败时仍可以编辑、删除和重测已有连接。
  const loading =
    providersQuery.isLoading || (catalogQuery.isLoading && !providers?.length);
  const error = providersQuery.isError
    ? modelConfigApiErrorMessage(providersQuery.error, "服务商加载失败，请重试")
    : undefined;
  const catalogError = catalogQuery.isError
    ? modelConfigApiErrorMessage(catalogQuery.error, "模型目录加载失败，请重试")
    : undefined;
  const empty = !loading && !error && !catalogError && !inventory.length;
  const catalogReady = Boolean(catalog && !catalogError);

  // 平台默认显示，自接模型默认隐藏。只更新当前分组的匹配项，保留其他选择。
  const saveVisibility = async (
    pointers: string[],
    platform: boolean,
    on: boolean,
    reload = false,
  ) => {
    if (!catalog) return false;
    const hidden = new Set(catalog.hidden_refs);
    const enabled = new Set(catalogEnabledRefs(catalog));
    for (const pointer of pointers) {
      if (on) hidden.delete(pointer);
      else if (platform) hidden.add(pointer);
      if (!platform) {
        if (on) enabled.add(pointer);
        else enabled.delete(pointer);
      }
    }
    setPending(true);
    try {
      const saved = await putPickerVisibility({
        refs: [...hidden],
        enabled_refs: [...enabled],
      });
      client.setQueryData<ModelCatalog>(
        modelKeys.catalog,
        (current) =>
          current && {
            ...current,
            hidden_refs: saved.refs,
            enabled_refs: saved.enabled_refs,
          },
      );
      if (reload) {
        await client.invalidateQueries({ queryKey: modelKeys.catalog });
      }
      return true;
    } catch (e) {
      notifyError(e, "保存失败，请重试");
      return false;
    } finally {
      setPending(false);
    }
  };

  const addCustom = async (section: SettingsChannelGroup, id: string) => {
    const providerId = section.group.providerId;
    const pointer = encodePointer(providerId, id);
    const known = section.rows.find((row) => row.pointer === pointer);
    if (known && !known.hidden) {
      notifySuccess("该模型已在输入框中显示");
    } else {
      const ok = await saveVisibility([pointer], false, true, !known);
      if (!ok) return false;
      notifySuccess("已在输入框中显示该模型");
    }
    if (filtered) reveal(providerId);
    else setOpened((prev) => ({ ...prev, [providerId]: true }));
    return true;
  };

  const saveName = async (pointer: string, name: string) => {
    setPending(true);
    try {
      await putModelDisplayName({ ref: pointer, display_name: name || null });
      await client.invalidateQueries({ queryKey: modelKeys.catalog });
    } catch (e) {
      notifyError(e, "改名失败，请重试");
    } finally {
      setPending(false);
    }
  };

  const masterOptions = useMemo(() => {
    const out: { value: string; label: string; slot: MasterModelSlot }[] = [];
    for (const { group, rows } of inventory) {
      const origin: "platform" | "byok" = isPlatformGroupId(group.providerId)
        ? "platform"
        : "byok";
      const prefix = origin === "platform" ? "平台" : group.providerLabel;
      for (const { option } of rows) {
        const slot: MasterModelSlot = {
          origin,
          model: option.model,
          provider_id: origin === "byok" ? group.providerId : null,
        };
        const value = `${origin}:${slot.provider_id ?? ""}:${slot.model}`;
        out.push({
          value,
          label: `${prefix} · ${option.label || option.model}`,
          slot,
        });
      }
    }
    return out;
  }, [inventory]);

  const defaultSlotValue = defaultSlot
    ? `${defaultSlot.origin}:${defaultSlot.provider_id ?? ""}:${defaultSlot.model}`
    : "";
  const masterSlotValue = masterSlot
    ? `${masterSlot.origin}:${masterSlot.provider_id ?? ""}:${masterSlot.model}`
    : "";

  const handleDefaultModelChange = async (value: string) => {
    setSavingModelSlot(true);
    try {
      const chosen = masterOptions.find((o) => o.value === value)?.slot ?? null;
      const res = await agentsApi.updateSettings({ default_model: chosen });
      setDefaultSlot(res.default_model);
      notifySuccess(
        res.default_model
          ? `全局默认模型已设为 ${res.default_model.model}`
          : "已恢复自动选择默认模型",
      );
    } catch (err) {
      notifyError(err, "保存全局默认模型失败");
    } finally {
      setSavingModelSlot(false);
    }
  };

  const handleMasterModelChange = async (value: string) => {
    setSavingModelSlot(true);
    try {
      const chosen = masterOptions.find((o) => o.value === value)?.slot ?? null;
      const res = await agentsApi.updateSettings({ master_model: chosen });
      setMasterSlot(res.master_model);
      notifySuccess(
        res.master_model
          ? `主 Agent 模型已设为 ${res.master_model.model}`
          : "主 Agent 已恢复跟随全局默认模型",
      );
    } catch (err) {
      notifyError(err, "保存主 Agent 模型失败");
    } finally {
      setSavingModelSlot(false);
    }
  };

  const addButton = (
    <Button
      size="sm"
      className="touch-row"
      icon={<Plus size={14} />}
      disabled={pending}
      onClick={() => controls.edit()}
    >
      添加服务商
    </Button>
  );
  return (
    <div>
      <PageHeader
        title="模型与服务商"
        action={!empty && !error && !loading ? addButton : undefined}
      />
      <SettingsStack>
        <SettingsAsync
          loading={loading}
          error={error}
          onRetry={() => void providersQuery.refetch()}
          variant={empty ? "card" : "inline"}
          empty={empty}
          emptyLabel="还没有模型。接入服务商后，选择要在输入框中显示的模型。"
          emptyAction={addButton}
        >
          {catalogError && (
            <SettingsAsync
              error={catalogError}
              onRetry={() => void catalogQuery.refetch()}
            />
          )}
          {masterOptions.length > 0 && (
            <SettingsSection title="默认模型" divided>
              <SettingRow
                label="全局默认模型"
                description="所有 Agent 默认使用该模型执行任务。"
                control={
                  <Select
                    aria-label="全局默认模型"
                    className="touch-row w-56 shrink-0"
                    disabled={savingModelSlot}
                    value={defaultSlotValue}
                    onChange={(e) =>
                      void handleDefaultModelChange(e.target.value)
                    }
                  >
                    <option value="">自动（跟随账号默认）</option>
                    {masterOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                }
              />
              <SettingRow
                label="主 Agent 专属模型"
                description="可选为「主 Agent」单独指定更强的调度模型；默认留空即跟随全局默认模型。"
                control={
                  <Select
                    aria-label="主 Agent 专属模型"
                    className="touch-row w-56 shrink-0"
                    disabled={savingModelSlot}
                    value={masterSlotValue}
                    onChange={(e) =>
                      void handleMasterModelChange(e.target.value)
                    }
                  >
                    <option value="">跟随全局默认模型</option>
                    {masterOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                }
              />
            </SettingsSection>
          )}
          {inventory.length > 0 && (
            <SettingsSection title="服务商与模型" contentClassName="space-y-4">
              <div className="flex items-center gap-2">
                <SearchField
                  className="flex-1"
                  inputClassName="touch-row"
                  value={query}
                  onValueChange={setQuery}
                  placeholder="搜索模型、ID 或服务商"
                  aria-label="筛选模型"
                />
                <Select
                  aria-label="输入框显示范围"
                  className="touch-row w-auto shrink-0"
                  value={visibility}
                  onChange={(event) => setVisibility(event.target.value)}
                >
                  <option value="all">全部模型</option>
                  <option value="visible">已显示 ({visibleCount})</option>
                  <option value="hidden">未显示</option>
                </Select>
              </div>
              {!sections.length && filtered && (
                <SettingsAsync
                  empty
                  emptyLabel="没有匹配的模型"
                  emptyAction={
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      清除筛选
                    </Button>
                  }
                />
              )}
              <div className="divide-y divide-border border-t border-border">
                {sections.map(({ section, matches }) => {
                  const id = section.group.providerId;
                  const provider = providers?.find((p) => p.id === id);
                  const defaultOpen =
                    provider?.status === "error" ||
                    !settingsChannelStartsCollapsed(section.rows.length);
                  return (
                    <div
                      key={id}
                      ref={id === revealId ? revealTarget : undefined}
                      className="scroll-mt-4"
                    >
                      <ChannelSection
                        section={section}
                        matches={matches}
                        provider={provider}
                        controls={controls}
                        filtered={filtered}
                        expanded={filtered || (opened[id] ?? defaultOpen)}
                        setExpanded={(open) =>
                          setOpened((prev) => ({ ...prev, [id]: open }))
                        }
                        pending={pending}
                        catalogReady={catalogReady}
                        refreshing={catalogQuery.isFetching}
                        onVisibility={(pointers, on) => {
                          void saveVisibility(
                            pointers,
                            isPlatformGroupId(id),
                            on,
                          );
                        }}
                        onRename={saveName}
                        onAdd={(value) => addCustom(section, value)}
                      />
                    </div>
                  );
                })}
              </div>
            </SettingsSection>
          )}
        </SettingsAsync>
      </SettingsStack>
      {controls.dialogs}
    </div>
  );
}

function ChannelSection({
  section,
  matches,
  provider,
  controls,
  filtered,
  expanded,
  setExpanded,
  pending,
  catalogReady,
  refreshing,
  onVisibility,
  onRename,
  onAdd,
}: {
  section: SettingsChannelGroup;
  matches: SettingsChannelRow[];
  provider?: LlmProviderView;
  controls: ReturnType<typeof useProviderControls>;
  filtered: boolean;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  pending: boolean;
  catalogReady: boolean;
  refreshing: boolean;
  onVisibility: (pointers: string[], on: boolean) => void;
  onRename: (pointer: string, name: string) => void;
  onAdd: (value: string) => Promise<boolean>;
}) {
  const { group, rows } = section;
  const name = provider ? group.providerLabel : "平台模型";
  const probe = controls.probes[group.providerId];
  const failed = probe?.error || provider?.status === "error";
  const testing = Boolean(probe?.testing);
  const busy = pending || testing || refreshing;
  const shown = rows.filter((row) => !row.hidden).length;
  const waiting = !rows.length && (testing || refreshing);
  const hiddenCount = matches.filter((row) => row.hidden).length;
  const shownCount = matches.length - hiddenCount;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const heading = (
    <>
      {!filtered && (
        <Chevron size={15} className="shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground" title={name}>
          {name}
        </span>
        {provider ? (
          <ProviderStatus provider={provider} probe={probe} />
        ) : (
          <span className="block text-xs text-muted-foreground">
            使用平台额度
          </span>
        )}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {waiting
          ? "获取中…"
          : !catalogReady
            ? "目录未加载"
            : rows.length
              ? `已显示 ${shown} / ${rows.length}`
              : "暂无模型"}
      </span>
    </>
  );
  const headerClass =
    "flex min-w-0 flex-1 items-center gap-2.5 py-3 text-left";

  const bulkAction = (show: boolean, count: number) => {
    if (!count) return null;
    const verb = show ? "显示" : "隐藏";
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={busy || !catalogReady}
        className="touch-row text-muted-foreground hover:text-foreground"
        onClick={() =>
          onVisibility(
            matches
              .filter((row) => row.hidden === show)
              .map((row) => row.pointer),
            show,
          )
        }
      >
        {filtered ? `${verb}匹配的 ${count} 项` : `全部${verb}`}
      </Button>
    );
  };

  return (
    <section>
      <div className="flex items-center gap-1">
        {filtered ? (
          <div className={headerClass}>{heading}</div>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className={cn(
              headerClass,
              "-mx-2 touch-row rounded-lg px-2 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
          >
            {heading}
          </button>
        )}
        {provider && (
          <ProviderMenu
            provider={provider}
            controls={controls}
            disabled={pending || testing}
            onTest={() => {
              setExpanded(true);
              void controls.test(provider.id);
            }}
          />
        )}
      </div>
      {expanded &&
        (matches.length > 0 || failed || (catalogReady && !waiting)) && (
          <div className="pb-3 pl-6">
            {provider && (
              <ProviderIssue
                provider={provider}
                controls={controls}
                disabled={pending}
              />
            )}
            {catalogReady &&
              !waiting &&
              provider &&
              !failed &&
              !testing &&
              (!rows.length ? (
                <p className="py-2 text-xs text-muted-foreground">
                  未获取到模型列表。可手动填写服务商提供的模型 ID。
                </p>
              ) : !shown && !filtered ? (
                <p className="py-2 text-xs text-muted-foreground">
                  打开下方开关，就能在输入框中选择对应模型。
                </p>
              ) : null)}
            {matches.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-xs text-muted-foreground">
                  <span>在输入框中显示</span>
                  <div className="ml-auto flex flex-wrap justify-end gap-1">
                    {bulkAction(true, hiddenCount)}
                    {bulkAction(false, shownCount)}
                  </div>
                </div>
                <div className="divide-y divide-border/70 border-t border-border/70">
                  <ModelRows
                    matches={matches}
                    editable={Boolean(provider)}
                    disabled={busy || !catalogReady}
                    onVisibility={onVisibility}
                    onRename={onRename}
                  />
                </div>
              </>
            )}
            {provider && catalogReady && !waiting && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
                <ManualModel disabled={busy} onAdd={onAdd} />
                {!testing && !failed && (
                  <ToolsCapabilityBadge
                    supportsTools={provider.supports_tools}
                  />
                )}
              </div>
            )}
          </div>
        )}
    </section>
  );
}

function ModelRows({
  matches,
  editable,
  disabled,
  onVisibility,
  onRename,
}: {
  matches: SettingsChannelRow[];
  editable: boolean;
  disabled: boolean;
  onVisibility: (pointers: string[], on: boolean) => void;
  onRename: (pointer: string, name: string) => void;
}) {
  return clusterSettingsRows(matches).map((cluster, index) => (
    <div key={cluster.vendor ?? "single"}>
      {cluster.vendor && (
        <p
          className={cn(
            "py-2 text-xs font-medium text-muted-foreground",
            index > 0 && "border-t border-border/70",
          )}
        >
          {cluster.vendor}
        </p>
      )}
      {cluster.rows.map(({ option, pointer, hidden }, rowIndex) => (
        <SettingRow
          key={pointer}
          surface="flat"
          className="group/model py-2.5"
          divider={rowIndex > 0}
          label={
            editable ? (
              <ModelRowName
                name={option.label}
                disabled={disabled}
                onSave={(value) => onRename(pointer, value)}
              />
            ) : (
              <span className="block truncate" title={option.label}>
                {option.label}
              </span>
            )
          }
          description={
            option.model !== option.label || option.available === false ? (
              <>
                {option.model !== option.label && (
                  <span
                    className="block truncate font-mono"
                    title={option.model}
                  >
                    {option.model}
                  </span>
                )}
                {option.available === false && (
                  <span className="block">
                    {unavailableReasonCopy(option.unavailableReason) ??
                      "当前不可用"}
                  </span>
                )}
              </>
            ) : undefined
          }
          control={
            <Switch
              checked={!hidden}
              label={`${hidden ? "显示" : "隐藏"} ${option.label}`}
              disabled={disabled}
              className="relative max-md:after:absolute max-md:after:-inset-x-1 max-md:after:-inset-y-3"
              onCheckedChange={(checked) => onVisibility([pointer], checked)}
            />
          }
        />
      ))}
    </div>
  ));
}

function ManualModel({
  disabled,
  onAdd,
}: {
  disabled: boolean;
  onAdd: (value: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setText("");
  };
  const submit = async () => {
    if (!text.trim() || disabled) return;
    if (await onAdd(text.trim())) close();
  };

  if (!open) {
    return (
      <button
        type="button"
        className="touch-row inline-flex items-center gap-1.5 py-2 text-xs text-primary hover:underline disabled:opacity-60"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Plus size={14} />
        手动添加模型
      </button>
    );
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <CustomModelIdField
        inputRef={input}
        value={text}
        disabled={disabled}
        onChange={setText}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          } else if (event.key === "Escape") close();
        }}
      />
      <div className="ml-auto flex justify-end gap-2 max-md:w-full">
        <Button
          variant="outline"
          className="touch-row"
          disabled={disabled}
          onClick={close}
        >
          取消
        </Button>
        <Button
          className="touch-row"
          disabled={disabled || !text.trim()}
          onClick={() => void submit()}
        >
          添加并显示
        </Button>
      </div>
    </div>
  );
}

function ModelRowName({
  name,
  disabled,
  onSave,
}: {
  name: string;
  disabled: boolean;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (!editing) return;
    done.current = false;
    ref.current?.focus();
    ref.current?.select();
  }, [editing]);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    if (save && value.trim() !== name) onSave(value.trim());
  };

  if (!editing) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate" title={name}>
          {name}
        </span>
        <SimpleTooltip label="改名">
          <IconButton
            size="sm"
            className="touch-target md:opacity-0 md:group-hover/model:opacity-100 md:group-focus-within/model:opacity-100 pointer-coarse:opacity-100"
            disabled={disabled}
            aria-label={`改名 ${name}`}
            onClick={() => {
              setValue(name);
              setEditing(true);
            }}
          >
            <Pencil size={14} />
          </IconButton>
        </SimpleTooltip>
      </span>
    );
  }

  return (
    <Input
      ref={ref}
      value={value}
      maxLength={64}
      disabled={disabled}
      placeholder="目录名"
      aria-label={`改名 ${name}`}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
      className="touch-row max-w-48"
    />
  );
}
