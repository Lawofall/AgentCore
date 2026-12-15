import {
  SettingField,
  SettingRow,
  SettingsFormMessage,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import {
  Button,
  ConfirmDialog,
  Input,
  PageHeader,
} from "@/components/ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errMsg } from "@/lib/errMsg";
import { signOut } from "@/lib/signOut";
import { notifySuccess } from "@/lib/toast";
import {
  changePassword,
  deleteAccount,
  revokeOtherSessions,
  updateProfile,
} from "@/services/auth";
import { useAuthStore } from "@/stores/auth";
import { Loader2 } from "lucide-react";
import { useState } from "react";

/**
 * 账户设置 (/more/account) — 零卡片平面流：
 * 个人资料 / 安全与会话（修改密码收进弹窗）/ 危险区域（注销）。
 */
export function AccountSettings() {
  return (
    <div>
      <PageHeader title="账户设置" />
      <SettingsStack>
        <ProfileSection />
        <SecurityAndSessionSection />
        <DangerSection />
      </SettingsStack>
    </div>
  );
}

/** 个人资料：只读邮箱 + 行内昵称保存。 */
function ProfileSection() {
  const user = useAuthStore((s) => s.user);
  const setAuthenticated = useAuthStore((s) => s.setAuthenticated);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedName = displayName.trim();
  const dirty = trimmedName !== (user?.displayName ?? "");
  const nicknameErr = trimmedName.length === 0 ? "昵称不能为空" : null;
  const canSave = dirty && !nicknameErr && !saving;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateProfile({ displayName: trimmedName });
      setAuthenticated(updated);
      setDisplayName(updated.displayName);
      notifySuccess("昵称已更新");
    } catch (e) {
      setError(errMsg(e, "保存失败，请重试"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection title="个人资料" divided>
      <SettingRow
        label="邮箱"
        value={user?.email ?? "—"}
      />
      <div className="py-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
          <div className="min-w-0">
            <label
              htmlFor="account-profile-display-name"
              className="block text-sm text-foreground"
            >
              昵称
            </label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              用于侧栏与账户标识展示。
            </p>
          </div>
          <div className="flex w-full shrink-0 items-center gap-2 md:w-72">
            <Input
              id="account-profile-display-name"
              value={displayName}
              maxLength={200}
              placeholder="你的昵称"
              onChange={(e) => {
                setError(null);
                setDisplayName(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canSave) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <Button
              size="sm"
              className="shrink-0"
              disabled={!canSave}
              icon={
                saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : undefined
              }
              onClick={() => void save()}
            >
              保存
            </Button>
          </div>
        </div>
        {nicknameErr && (
          <p className="mt-1.5 text-xs text-destructive" role="alert">
            {nicknameErr}
          </p>
        )}
        <SettingsFormMessage className="mt-1.5">{error}</SettingsFormMessage>
      </div>
    </SettingsSection>
  );
}

/** 安全与会话：修改密码（弹窗）、退出登录、退出其他设备。 */
function SecurityAndSessionSection() {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const logout = () => {
    setLogoutBusy(true);
    void signOut().finally(() => setLogoutBusy(false));
  };

  const confirmRevokeOthers = async () => {
    setRevokeOpen(false);
    setRevokeBusy(true);
    setError(null);
    try {
      await revokeOtherSessions();
      notifySuccess("已退出其他所有设备");
    } catch (e) {
      setError(errMsg(e, "操作失败，请重试"));
    } finally {
      setRevokeBusy(false);
    }
  };

  return (
    <SettingsSection title="安全与会话" divided>
      <SettingRow
        label="登录密码"
        description="修改当前账户的登录密码，其他设备需重新登录。"
        control={
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => setPasswordOpen(true)}
          >
            修改密码
          </Button>
        }
      />
      <SettingRow
        label="退出当前账号"
        description="结束本次会话并返回登录页，其他设备不受影响。"
        control={
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={logoutBusy || revokeBusy}
            icon={
              logoutBusy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : undefined
            }
            onClick={logout}
          >
            退出登录
          </Button>
        }
      />
      <SettingRow
        label="退出其他所有设备"
        description="强制登出除当前设备外的所有其他登录会话。"
        control={
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={logoutBusy || revokeBusy}
            icon={
              revokeBusy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : undefined
            }
            onClick={() => setRevokeOpen(true)}
          >
            退出其他设备
          </Button>
        }
      />
      {error && (
        <div className="py-2">
          <SettingsFormMessage>{error}</SettingsFormMessage>
        </div>
      )}

      <ChangePasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
      />

      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        title="退出其他所有设备"
        description="除当前设备外，所有其他已登录设备都需要重新登录。"
        confirmLabel="全部退出"
        tone="danger"
        onConfirm={() => void confirmRevokeOthers()}
      />
    </SettingsSection>
  );
}

/** 修改密码弹窗：收起低频表单，保持账户主页面清爽。 */
function ChangePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  };

  const tooShort = next.length > 0 && next.length < 8;
  const mismatch = confirm.length > 0 && next !== confirm;
  const canSave =
    current.length > 0 && next.length >= 8 && next === confirm && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await changePassword(current, next);
      reset();
      onOpenChange(false);
      notifySuccess("密码已更新", { description: "其他设备需要重新登录。" });
    } catch (e) {
      setError(errMsg(e, "修改失败，请重试"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen && !saving) {
          reset();
          onOpenChange(false);
        }
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>修改密码</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3 py-1">
          <SettingField label="当前密码" htmlFor="account-password-current">
            <Input
              id="account-password-current"
              type="password"
              value={current}
              autoComplete="current-password"
              autoFocus
              onChange={(e) => setCurrent(e.target.value)}
            />
          </SettingField>
          <SettingField
            label="新密码"
            htmlFor="account-password-new"
            error={tooShort ? "至少 8 位" : null}
          >
            <Input
              id="account-password-new"
              type="password"
              value={next}
              autoComplete="new-password"
              onChange={(e) => setNext(e.target.value)}
            />
          </SettingField>
          <SettingField
            label="确认新密码"
            htmlFor="account-password-confirm"
            error={mismatch ? "两次输入的新密码不一致" : null}
          >
            <Input
              id="account-password-confirm"
              type="password"
              value={confirm}
              autoComplete="new-password"
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canSave) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
          </SettingField>
          <SettingsFormMessage>{error}</SettingsFormMessage>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
          >
            取消
          </Button>
          <Button
            size="sm"
            disabled={!canSave}
            icon={
              saving ? (
                <Loader2 size={14} className="animate-spin" />
              ) : undefined
            }
            onClick={() => void save()}
          >
            更新密码
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 危险区域：固定页底、克制无大面积红底，操作必经密码确认。 */
function DangerSection() {
  const [open, setOpen] = useState(false);

  return (
    <SettingsSection title="危险区域" tone="danger" divided>
      <SettingRow
        label="注销账户"
        description="永久停用此账户，并释放邮箱以供重新注册。"
        control={
          <Button
            variant="danger"
            size="sm"
            className="shrink-0 border border-destructive/30"
            onClick={() => setOpen(true)}
          >
            注销账户
          </Button>
        }
      />
      <DeleteAccountDialog open={open} onOpenChange={setOpen} />
    </SettingsSection>
  );
}

/** Password-confirm modal for 注销; on success drops the app back to login. */
function DeleteAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password);
      useAuthStore.getState().setUnauthenticated();
    } catch (e) {
      setError(errMsg(e, "注销失败，请重试"));
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPassword("");
          setError(null);
        }
        onOpenChange(next);
      }}
      title="确认注销账户"
      description="此操作不可撤销。账户将被永久停用并匿名化，相关数据也会被清理。请输入密码以确认。"
      confirmLabel="确认注销"
      tone="danger"
      busy={busy}
      confirmDisabled={password.length === 0}
      onConfirm={() => void confirm()}
    >
      <Input
        type="password"
        value={password}
        aria-label="当前密码"
        placeholder="当前密码"
        autoComplete="current-password"
        onChange={(e) => {
          setError(null);
          setPassword(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && password && !busy) void confirm();
        }}
      />
      <SettingsFormMessage className="mt-2">{error}</SettingsFormMessage>
    </ConfirmDialog>
  );
}
