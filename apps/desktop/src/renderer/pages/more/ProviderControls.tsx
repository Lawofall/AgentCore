import {
  ModelKeyForm,
  modelConfigApiErrorMessage,
} from "@/components/llm/ModelKeyForm";
import { Button, ConfirmDialog, IconButton } from "@/components/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  llmModelProfileKeys,
  llmProviderKeys,
  modelKeys,
} from "@/lib/queryKeys";
import {
  type LlmProviderView,
  type LlmProvidersResponse,
  deleteLlmProvider,
  testLlmProvider,
} from "@/services/llmProviders";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Ellipsis,
  Loader2,
  Pencil,
  PlugZap,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";

type ProviderDialog =
  | { mode: "edit"; provider?: LlmProviderView }
  | { mode: "delete"; provider: LlmProviderView };

type Probe = { testing: boolean; error?: string };

export function useProviderControls(
  response: LlmProvidersResponse | undefined,
  reveal: (id: string) => void,
) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<ProviderDialog | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();

  const refresh = () => {
    void client.invalidateQueries({ queryKey: llmProviderKeys.list });
    void client.invalidateQueries({ queryKey: modelKeys.catalog });
    void client.invalidateQueries({ queryKey: llmModelProfileKeys.list });
  };

  // 保存和测连都直接返回脱敏的服务商视图，列表刷新前就能展示最新状态。
  const updateProvider = (provider: LlmProviderView) => {
    client.setQueryData<LlmProvidersResponse>(llmProviderKeys.list, (current) => {
      if (!current) return current;
      const providers = current.providers.some((p) => p.id === provider.id)
        ? current.providers.map((p) => (p.id === provider.id ? provider : p))
        : [...current.providers, provider];
      return { ...current, providers };
    });
  };

  // 不同服务商可以同时测连，按 id 保留本次测试的错误详情。
  const test = async (id: string) => {
    setProbes((prev) => ({ ...prev, [id]: { testing: true } }));
    let error: string | undefined;
    try {
      const result = await testLlmProvider(id);
      updateProvider(result);
      if (result.status === "error") {
        error = result.message || "请检查 API Key 和 Base URL 后重试。";
      }
    } catch (e) {
      error = modelConfigApiErrorMessage(e, "测试失败，请重试");
    } finally {
      setProbes((prev) => ({ ...prev, [id]: { testing: false, error } }));
      refresh();
    }
  };

  const saved = (provider: LlmProviderView) => {
    setDialog(null);
    updateProvider(provider);
    reveal(provider.id);
    void test(provider.id);
  };

  const remove = async (id: string) => {
    setDeleting(true);
    setDeleteError(undefined);
    try {
      await deleteLlmProvider(id);
      setDialog(null);
      refresh();
    } catch (e) {
      setDeleteError(modelConfigApiErrorMessage(e, "删除失败，请重试"));
    } finally {
      setDeleting(false);
    }
  };

  const edit = (provider?: LlmProviderView) =>
    setDialog({ mode: "edit", provider });
  const confirmDelete = (provider: LlmProviderView) => {
    setDeleteError(undefined);
    setDialog({ mode: "delete", provider });
  };
  const hasOtherSource =
    (response?.providers.length ?? 0) > 1 || response?.platform_available;
  const provider = dialog?.provider;
  const dialogs = dialog?.mode === "edit" ? (
    <ModelKeyForm
      providerId={provider?.id}
      initialLabel={provider?.label}
      initialBaseUrl={provider?.base_url}
      initialVendorId={provider?.vendor_id}
      initialMaskedKey={provider?.masked_key}
      submitLabel="保存并测试"
      onSaved={saved}
      onCancel={() => setDialog(null)}
    />
  ) : dialog?.mode === "delete" ? (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) setDialog(null);
      }}
      tone="danger"
      title={`删除服务商「${providerName(dialog.provider)}」？`}
      description={
        hasOtherSource
          ? "使用这个服务商的能力会改用其他服务商或平台额度，不会中断对话。"
          : "这是唯一的服务商，删除后将无法发起对话，直到重新接入。"
      }
      confirmLabel="删除"
      busy={deleting}
      onConfirm={() => void remove(dialog.provider.id)}
    >
      {deleteError && (
        <p role="alert" className="text-sm text-muted-foreground">
          {deleteError}
        </p>
      )}
    </ConfirmDialog>
  ) : null;

  return { edit, confirmDelete, test, probes, dialogs };
}

type Controls = ReturnType<typeof useProviderControls>;

function providerName(provider: LlmProviderView) {
  return provider.label.trim() || endpoint(provider.base_url);
}

/** 保留路径，便于分辨同一网关的不同接入端点。 */
function endpoint(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.host + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return url;
  }
}

export function ProviderStatus({
  provider,
  probe,
}: {
  provider: LlmProviderView;
  probe?: Probe;
}) {
  const address = endpoint(provider.base_url);
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span aria-live="polite" className="inline-flex shrink-0 items-center gap-1.5">
        {probe?.testing ? (
          <><Loader2 size={14} className="animate-spin" />测试中…</>
        ) : probe?.error || provider.status === "error" ? (
          <><XCircle size={14} />连接失败</>
        ) : provider.status === "active" ? (
          <span className="inline-flex items-center gap-1.5 text-success">
            <CheckCircle2 size={14} />已连接
          </span>
        ) : "未测试"}
      </span>
      <span className="truncate font-mono max-md:hidden" title={address}>
        {address}
      </span>
    </span>
  );
}

export function ProviderMenu({
  provider,
  controls,
  disabled,
  onTest,
}: {
  provider: LlmProviderView;
  controls: Controls;
  disabled: boolean;
  onTest: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          className="touch-target"
          size="md"
          disabled={disabled}
          aria-label={`管理服务商 ${providerName(provider)}`}
        >
          <Ellipsis size={17} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="touch-row" onSelect={onTest}>
          <PlugZap size={14} />测试连接
        </DropdownMenuItem>
        <DropdownMenuItem className="touch-row" onSelect={() => controls.edit(provider)}>
          <Pencil size={14} />编辑服务商
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="touch-row"
          variant="danger"
          onSelect={() => controls.confirmDelete(provider)}
        >
          <Trash2 size={14} />删除服务商
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProviderIssue({
  provider,
  controls,
  disabled,
}: {
  provider: LlmProviderView;
  controls: Controls;
  disabled: boolean;
}) {
  const probe = controls.probes[provider.id];
  if (probe?.testing || (!probe?.error && provider.status !== "error")) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-3">
      <p role="alert" className="min-w-0 grow basis-48 break-words text-xs text-muted-foreground">
        {probe?.error || provider.message || "请检查 API Key 和 Base URL 后重试。"}
      </p>
      <Button
        variant="outline"
        className="touch-row"
        disabled={disabled}
        onClick={() => controls.edit(provider)}
      >
        编辑连接
      </Button>
      <Button
        variant="neutral"
        className="touch-row"
        disabled={disabled}
        onClick={() => void controls.test(provider.id)}
      >
        重试
      </Button>
    </div>
  );
}
