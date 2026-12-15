import { SettingsStack } from "@/components/settings";
import { Button, IconButton, PageHeader, Textarea } from "@/components/ui";
import { notifyError, notifySuccess } from "@/lib/toast";
import { agentsApi } from "@/services/agents";
import { RefreshCw, Save } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useState } from "react";

/**
 * 工作空间「共享记忆」设置页：
 * 直接在画布上编辑全局共享记忆（SHARED.md），去外层 Card 套娃。
 */
export function KnowledgeSettings() {
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadShared = useCallback(async () => {
    setLoading(true);
    try {
      const doc = await agentsApi.getSharedMemory();
      setContent(doc.content);
      setSavedContent(doc.content);
    } catch (err) {
      notifyError(err, "加载共享记忆失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadShared();
  }, [loadShared]);

  const dirty = content !== savedContent;

  const handleSave = useCallback(async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      await agentsApi.putSharedMemory(content);
      setSavedContent(content);
      notifySuccess("已保存共享记忆，下回合立即对所有 Agent 生效");
    } catch (err) {
      notifyError(err, "保存共享记忆失败");
    } finally {
      setSaving(false);
    }
  }, [content, dirty, saving]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void handleSave();
    }
  };

  return (
    <div>
      <PageHeader
        title="共享记忆"
        action={
          <div className="flex items-center gap-2">
            <IconButton
              size="sm"
              aria-label="刷新共享记忆"
              onClick={() => void loadShared()}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </IconButton>
            <Button
              size="sm"
              disabled={!dirty || saving}
              onClick={() => void handleSave()}
            >
              <Save size={14} />
              <span>{saving ? "保存中…" : "保存"}</span>
            </Button>
          </div>
        }
      />

      <SettingsStack className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            对应本地 <code className="font-mono">SHARED.md</code>
            ，默认每回合注入所有 Agent；Agent 修改前会先征求你的确认。
          </span>
          {dirty && (
            <span className="shrink-0 text-primary">
              有未保存更改（Ctrl+S 保存）
            </span>
          )}
        </div>

        <Textarea
          aria-label="共享记忆内容"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={20}
          placeholder="例如：默认使用中文简洁回复；代码注释用英文；长参考文档放工作目录并在此留路径指针。"
          className="font-mono text-xs leading-relaxed"
        />
      </SettingsStack>
    </div>
  );
}
