import { SettingField, SettingsFormMessage } from "@/components/settings";
import {
  Button,
  IconButton,
  Input,
  Select,
  fieldSurfaceClass,
} from "@/components/ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  type ByokProviderId,
  DEFAULT_BYOK_PROVIDER_ID,
  canonicalizeByokApiRoot,
  getByokProviderPreset,
  isCustomByokProvider,
  listByokProviderOptions,
  parseByokVendorId,
} from "@/lib/byokProviderPresets";
import { cn } from "@/lib/utils";
import { ApiError } from "@/services/api";
import {
  type LlmProviderView,
  type UpdateLlmProviderInput,
  createLlmProvider,
  updateLlmProvider,
} from "@/services/llmProviders";
import { ExternalLink, Eye, EyeOff, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

/** Same phrasing as LoginPage / lib/errors — admin sessions cannot use product APIs. */
export const ADMIN_PRODUCT_FORBIDDEN_MESSAGE =
  "此账号为管理员账号，请使用管理后台登录";

const BASE_URL_HINT =
  "须为云端可访问的公网地址，内网通常不可用；只填域名会补 /v1，已有路径原样使用。";

/**
 * 404/501 on model-config routes usually means the desktop build is calling a
 * retired path (前后端协议硬切) — not a transient failure. Guide to 设置·关于.
 */
export const CLIENT_VERSION_MISMATCH_MESSAGE =
  "当前客户端版本过旧，请到设置 · 关于检查更新";

export function modelConfigApiErrorMessage(
  e: unknown,
  fallback: string,
): string {
  if (e instanceof ApiError) {
    if (e.code === "ADMIN_PRODUCT_FORBIDDEN") {
      return ADMIN_PRODUCT_FORBIDDEN_MESSAGE;
    }
    // Protocol hard-cut / missing route — prefer upgrade copy over generic 加载失败.
    if (e.status === 404 || e.status === 501) {
      return CLIENT_VERSION_MISMATCH_MESSAGE;
    }
    if (e.serverMessage) return e.serverMessage;
    try {
      const body = JSON.parse(e.body) as { error?: { message?: string } };
      if (body.error?.message) return body.error.message;
    } catch {
      /* non-JSON body */
    }
  }
  return fallback;
}

export type ModelKeyFormProps = {
  /** Present = 编辑该服务商（PATCH）；缺省 = 新增一个服务商（POST）。 */
  providerId?: string;
  initialLabel?: string;
  initialBaseUrl?: string;
  /** Saved vendor identity. Edit uses this; never inferred from Base URL. */
  initialVendorId?: string;
  /** Server fingerprint of the stored key (prefix…suffix). Edit only. */
  initialMaskedKey?: string | null;
  onSaved: (provider: LlmProviderView) => void;
  onCancel: () => void;
  /** Override primary CTA label (defaults: 保存 / 添加). */
  submitLabel?: string;
};

/**
 * 模型与服务商共用的接入、编辑弹窗。关闭时销毁表单和未提交的密钥。
 *
 * 主路径 = 厂商 + 名称 + Key + Base URL。
 * 预设厂商预填官方端点；自定义端点 Base URL 必填。
 * 对话日常选模型在输入框，不在本表单。
 */
export function ModelKeyForm({
  providerId,
  initialLabel = "",
  initialBaseUrl = "",
  initialVendorId,
  initialMaskedKey,
  onSaved,
  onCancel,
  submitLabel,
}: ModelKeyFormProps) {
  const isEdit = !!providerId;
  const formId = useId();
  const providerPresetId = `${formId}-provider-preset`;
  const labelId = `${formId}-label`;
  const apiKeyId = `${formId}-api-key`;
  const baseUrlId = `${formId}-base-url`;
  const [apiKey, setApiKey] = useState("");
  const [replacingKey, setReplacingKey] = useState(false);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const [providerPreset, setProviderPreset] = useState<ByokProviderId>(() => {
    if (initialVendorId) return parseByokVendorId(initialVendorId);
    if (isEdit) return "custom";
    return DEFAULT_BYOK_PROVIDER_ID;
  });
  const [label, setLabel] = useState(() => {
    if (initialLabel.trim()) return initialLabel;
    const preset = initialVendorId
      ? parseByokVendorId(initialVendorId)
      : isEdit
        ? "custom"
        : DEFAULT_BYOK_PROVIDER_ID;
    return isCustomByokProvider(preset)
      ? ""
      : getByokProviderPreset(preset).label;
  });
  const [baseUrl, setBaseUrl] = useState(() => {
    if (initialBaseUrl.trim()) return initialBaseUrl;
    return getByokProviderPreset(DEFAULT_BYOK_PROVIDER_ID).baseUrl;
  });
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCustom = isCustomByokProvider(providerPreset);
  const preset = !isCustom ? getByokProviderPreset(providerPreset) : null;
  const savedFingerprint = isEdit ? (initialMaskedKey ?? "").trim() : "";
  const showSavedChip = Boolean(savedFingerprint) && !replacingKey;

  useEffect(() => {
    if (replacingKey) apiKeyRef.current?.focus();
  }, [replacingKey]);

  const selectProvider = (next: ByokProviderId) => {
    if (next === providerPreset) return;
    setProviderPreset(next);
    if (isCustomByokProvider(next)) {
      setBaseUrl("");
      setLabel("");
    } else {
      const p = getByokProviderPreset(next);
      setBaseUrl(p.baseUrl);
      setLabel(p.label);
    }
  };

  const keyOk = (isEdit && !replacingKey) || apiKey.trim().length > 0;
  const canSave = keyOk && baseUrl.trim().length > 0 && !saving;
  const cta = submitLabel ?? (isEdit ? "保存" : "添加");

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const trimmedKey = apiKey.trim();
      if (isEdit && providerId) {
        const body: UpdateLlmProviderInput = {
          label: label.trim(),
          base_url: canonicalizeByokApiRoot(baseUrl.trim()) || null,
          vendor_id: providerPreset,
        };
        // 省略 api_key 保留已存密文——只有用户重新填写时才带上。
        if (trimmedKey) body.api_key = trimmedKey;
        onSaved(await updateLlmProvider(providerId, body));
      } else {
        onSaved(
          await createLlmProvider({
            label: label.trim(),
            api_key: trimmedKey,
            vendor_id: providerPreset,
            base_url: canonicalizeByokApiRoot(baseUrl.trim()) || null,
          }),
        );
      }
    } catch (e) {
      setError(modelConfigApiErrorMessage(e, "保存失败，请重试"));
    } finally {
      setSaving(false);
    }
  };

  const fields = (
    <DialogBody className="py-2">
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <SettingField
          label="厂商预设"
          htmlFor={providerPresetId}
          layout="inline"
        >
          <Select
            id={providerPresetId}
            value={providerPreset}
            onChange={(e) => selectProvider(e.target.value as ByokProviderId)}
            className="touch-row"
          >
            {listByokProviderOptions().map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </Select>
        </SettingField>
        <SettingField label="名称" htmlFor={labelId} layout="inline">
          <Input
            id={labelId}
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="如 DeepSeek、火山方舟"
            className="touch-row"
            autoComplete="off"
            spellCheck={false}
          />
        </SettingField>
        <SettingField
          label="API Key"
          htmlFor={apiKeyId}
          action={
            preset?.keyHelpUrl ? (
              <a
                href={preset.keyHelpUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
              >
                前往 {preset.label} 创建 API Key
                <ExternalLink size={14} />
              </a>
            ) : undefined
          }
        >
          <div>
            {showSavedChip ? (
              <div
                className={cn(
                  fieldSurfaceClass,
                  "touch-row flex h-8 w-full items-center gap-1 pl-2.5 pr-1 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring",
                )}
                // biome-ignore lint/a11y/useSemanticElements: saved-key chip plus replace control, not a form fieldset.
                role="group"
                aria-labelledby={`${apiKeyId}-label`}
              >
                <span className="min-w-0 flex-1 truncate font-mono">
                  {savedFingerprint}
                </span>
                <button
                  type="button"
                  className="touch-target inline-flex h-6 shrink-0 items-center rounded-lg px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none"
                  onClick={() => setReplacingKey(true)}
                >
                  更换
                </button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  ref={apiKeyRef}
                  id={apiKeyId}
                  type={reveal ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={isEdit ? "粘贴新的 Key 以替换" : "sk-..."}
                  autoComplete="off"
                  spellCheck={false}
                  aria-labelledby={`${apiKeyId}-label`}
                  className="touch-row w-full pr-12 font-mono"
                />
                <SimpleTooltip label={reveal ? "隐藏" : "显示"}>
                  <IconButton
                    onClick={() => setReveal((r) => !r)}
                    aria-label={reveal ? "隐藏" : "显示"}
                    className="touch-target absolute right-1 top-1/2 size-6 -translate-y-1/2"
                  >
                    {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
                  </IconButton>
                </SimpleTooltip>
              </div>
            )}
            {isEdit && savedFingerprint && !showSavedChip ? (
              <button
                type="button"
                className="touch-row mt-2 text-xs text-muted-foreground hover:underline"
                onClick={() => {
                  setApiKey("");
                  setReveal(false);
                  setReplacingKey(false);
                }}
              >
                取消更换
              </button>
            ) : null}
          </div>
        </SettingField>
        <SettingField label="Base URL" htmlFor={baseUrlId} hint={BASE_URL_HINT}>
          <Input
            id={baseUrlId}
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={
              isCustom
                ? "https://your-endpoint.example/v1"
                : (preset?.baseUrl ?? "")
            }
            autoComplete="off"
            spellCheck={false}
            className="touch-row font-mono"
          />
        </SettingField>
        <p className="text-xs text-muted-foreground">
          API Key 会加密保存。连接测试仅检查服务商，具体模型还需相应的访问权限。
        </p>
      </fieldset>
    </DialogBody>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onCancel();
      }}
    >
      <DialogContent
        size="lg"
        showClose={!saving}
        aria-describedby={undefined}
        className="flex max-h-[min(80vh,40rem)] w-[calc(100%-2rem)] flex-col"
      >
        <DialogHeader>
          <DialogTitle>{isEdit ? "编辑服务商" : "添加服务商"}</DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) void save();
          }}
        >
          {fields}
          <SettingsFormMessage className="px-5 pt-2">{error}</SettingsFormMessage>
          <DialogFooter className="shrink-0">
            <Button
              variant="outline"
              size="md"
              className="touch-row"
              disabled={saving}
              onClick={onCancel}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="md"
              className="touch-row"
              disabled={!canSave}
              icon={
                saving ? <Loader2 size={14} className="animate-spin" /> : undefined
              }
            >
              {saving ? "保存中…" : cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
