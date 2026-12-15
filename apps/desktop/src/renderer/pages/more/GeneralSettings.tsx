import {
  SettingRow,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import {
  Button,
  IconButton,
  Input,
  PageHeader,
  SegmentedControl,
} from "@/components/ui";
import { Switch } from "@/components/ui/Switch";
import {
  FONT_SIZE_ITEMS,
  ZOOM_MAX,
  ZOOM_MIN,
  formatZoomPercent,
} from "@/lib/appearance";
import { type Theme, resolveDark } from "@/lib/theme";
import { notifyError, notifySuccess } from "@/lib/toast";
import { useNarrowLayout } from "@/lib/useNarrowLayout";
import { agentsApi } from "@/services/agents";
import { useUIStore } from "@/stores/ui";
import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";

const SEND_MODE_ITEMS = [
  { value: "enter", label: "Enter 发送" },
  { value: "newline", label: "Enter 换行" },
] as const;

const THEME_ITEMS: { value: Theme; label: string }[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];

/**
 * 通用设置（/more/general）— 外观、工作目录、交互与通知。
 * 零卡片平面流：每项单行对齐，2~3 项互斥选项统一走 SegmentedControl。
 */
export function GeneralSettings() {
  const isNarrow = useNarrowLayout();
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const fontSize = useUIStore((s) => s.fontSize);
  const setFontSize = useUIStore((s) => s.setFontSize);
  const zoom = useUIStore((s) => s.zoom);
  const nudgeZoom = useUIStore((s) => s.nudgeZoom);
  const resetZoom = useUIStore((s) => s.resetZoom);
  const sendOnEnter = useUIStore((s) => s.sendOnEnter);
  const setSendOnEnter = useUIStore((s) => s.setSendOnEnter);
  const osNotifications = useUIStore((s) => s.osNotifications);
  const setOsNotifications = useUIStore((s) => s.setOsNotifications);

  const [workspaceInput, setWorkspaceInput] = useState("");
  const [savedWorkspace, setSavedWorkspace] = useState<string | null>(null);
  const [defaultWorkspace, setDefaultWorkspace] = useState("");
  const [savingWorkspace, setSavingWorkspace] = useState(false);

  useEffect(() => {
    let alive = true;
    void agentsApi
      .getSettings()
      .then((res) => {
        if (!alive) return;
        setSavedWorkspace(res.workspace_dir);
        setWorkspaceInput(res.workspace_dir ?? "");
        setDefaultWorkspace(res.default_workspace_dir);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const saveWorkspace = async (nextDir: string | null) => {
    setSavingWorkspace(true);
    try {
      const res = await agentsApi.updateSettings({ workspace_dir: nextDir });
      setSavedWorkspace(res.workspace_dir);
      setWorkspaceInput(res.workspace_dir ?? "");
      setDefaultWorkspace(res.default_workspace_dir);
      notifySuccess("全局默认工作目录已更新");
    } catch (err) {
      notifyError(err, "保存工作目录失败");
    } finally {
      setSavingWorkspace(false);
    }
  };

  const workspaceDirty = (workspaceInput.trim() || null) !== savedWorkspace;
  const themeDescription =
    theme === "system"
      ? `随操作系统外观自动切换 · 当前解析为「${resolveDark("system") ? "深色" : "浅色"}」`
      : "选择界面配色模式。";

  return (
    <div>
      <PageHeader title="通用" />

      <SettingsStack>
        <SettingsSection title="外观" divided>
          {!isNarrow && (
            <SettingRow
              label="主题"
              description={themeDescription}
              control={
                <SegmentedControl<Theme>
                  aria-label="主题"
                  value={theme}
                  onChange={setTheme}
                  items={THEME_ITEMS}
                  fit
                  className="w-56 shrink-0"
                />
              }
            />
          )}

          <SettingRow
            label="字号"
            description="调节消息与界面阅读字号。"
            control={
              <SegmentedControl
                aria-label="字号"
                value={fontSize}
                onChange={setFontSize}
                items={FONT_SIZE_ITEMS}
                fit
                className="w-44 shrink-0"
              />
            }
          />

          {!isNarrow && (
            <SettingRow
              label="界面缩放"
              description="按比例缩放桌面窗口内容。"
              control={
                <div className="flex shrink-0 items-center gap-1">
                  <IconButton
                    size="sm"
                    aria-label="缩小界面"
                    disabled={zoom <= ZOOM_MIN}
                    onClick={() => nudgeZoom(-1)}
                  >
                    <Minus size={15} />
                  </IconButton>
                  <button
                    type="button"
                    className="min-w-12 rounded-lg px-1.5 py-1 text-center text-sm tabular-nums text-foreground transition-colors hover:bg-accent disabled:hover:bg-transparent"
                    aria-label="恢复默认缩放"
                    disabled={zoom === 1}
                    onClick={resetZoom}
                  >
                    {formatZoomPercent(zoom)}
                  </button>
                  <IconButton
                    size="sm"
                    aria-label="放大界面"
                    disabled={zoom >= ZOOM_MAX}
                    onClick={() => nudgeZoom(1)}
                  >
                    <Plus size={15} />
                  </IconButton>
                </div>
              }
            />
          )}
        </SettingsSection>

        {!isNarrow && (
          <SettingsSection title="工作目录" divided>
            <div className="space-y-3 py-3">
              <div>
                <label
                  htmlFor="general-default-workspace"
                  className="block text-sm text-foreground"
                >
                  全局默认工作目录
                </label>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  所有 Agent 共用的默认路径，留空使用默认目录（
                  {defaultWorkspace || "~/Documents/AgentCore"}）。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  id="general-default-workspace"
                  value={workspaceInput}
                  onChange={(e) => setWorkspaceInput(e.target.value)}
                  placeholder={defaultWorkspace || "~/Documents/AgentCore"}
                  aria-label="全局默认工作目录"
                  className="font-mono text-xs"
                />
                {savedWorkspace && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    disabled={savingWorkspace}
                    onClick={() => void saveWorkspace(null)}
                  >
                    恢复默认
                  </Button>
                )}
                <Button
                  size="sm"
                  className="shrink-0"
                  disabled={!workspaceDirty || savingWorkspace}
                  onClick={() =>
                    void saveWorkspace(workspaceInput.trim() || null)
                  }
                >
                  {savingWorkspace ? "保存中…" : "保存"}
                </Button>
              </div>
            </div>
          </SettingsSection>
        )}

        <SettingsSection title="交互与通知" divided>
          <SettingRow
            label="发送方式"
            description="选择输入框中按 Enter 键的行为。"
            control={
              <SegmentedControl
                aria-label="发送方式"
                value={sendOnEnter ? "enter" : "newline"}
                onChange={(v) => setSendOnEnter(v === "enter")}
                items={SEND_MODE_ITEMS}
                fit
                className="w-56 shrink-0"
              />
            }
          />

          {!isNarrow && (
            <SettingRow
              label="系统通知"
              description="关闭后仅停用系统横幅，侧栏状态灯与应用内提示仍保留。"
              control={
                <Switch
                  checked={osNotifications}
                  label="系统通知"
                  onCheckedChange={setOsNotifications}
                />
              }
            />
          )}
        </SettingsSection>
      </SettingsStack>
    </div>
  );
}
