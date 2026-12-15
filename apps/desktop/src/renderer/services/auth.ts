import { normalizeEmailCodeExpiresIn } from "@/lib/emailAuth";
import { logEvent } from "@/lib/log";
import {
  clearBearerTokens,
  getBearerTokens,
  hydrateBearerTokens,
  isBearerAuth,
  sessionCredentials,
  setBearerTokens,
} from "@/lib/sessionAuth";
import {
  ApiError,
  BASE_URL,
  NetworkError,
  api,
  bootstrapRequest,
  clearCsrfToken,
  fetchWithTimeout,
  tryRefresh,
} from "@/services/api";
import { disablePush } from "@/services/push";
import type { AuthUser } from "@/stores/auth";
import type { components } from "@/types/api.generated";
import { restPath } from "@agentcore/contract-rest-types/paths";

/** Server user payload (`/auth/me|register`), generated from OpenAPI. */
type BackendUser = components["schemas"]["UserResponse"];
type LoginResponse = components["schemas"]["LoginResponse"];
type TokenResponse = components["schemas"]["TokenResponse"];
type StatusResponse = components["schemas"]["StatusResponse"];
type EmailCodeAccepted = components["schemas"]["EmailCodeAcceptedResponse"];
type RegisterSendCodeBody = components["schemas"]["RegisterSendCodeRequest"];
type RegisterVerifyBody = components["schemas"]["RegisterVerifyRequest"];
type PasswordForgotBody = components["schemas"]["PasswordForgotRequest"];
type PasswordResetBody = components["schemas"]["PasswordResetRequest"];

function toUser(u: BackendUser): AuthUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
  };
}

/** Resolve the current session during cold-start bootstrap (bounded wait). */
async function bootstrapFetchMe(): Promise<AuthUser> {
  return toUser(await bootstrapRequest<BackendUser>("/v1/auth/me"));
}

export async function fetchMe(): Promise<AuthUser> {
  return toUser(await api.get<BackendUser>("/v1/auth/me"));
}

export async function login(
  email: string,
  password: string,
): Promise<AuthUser> {
  if (isBearerAuth()) {
    const body = await api.post<TokenResponse>("/v1/auth/token", {
      email,
      password,
    });
    if (!body.user) {
      throw new Error("登录响应缺少用户信息");
    }
    setBearerTokens({
      access_token: body.access_token,
      refresh_token: body.refresh_token,
    });
    return toUser(body.user);
  }
  const body = await api.post<LoginResponse>("/v1/auth/login", {
    email,
    password,
  });
  if (!body.user) {
    throw new Error("登录响应缺少用户信息");
  }
  const user = toUser(body.user);
  await persistDesktopAuthCookies();
  return user;
}

/** Electron: re-stamp HTTP cookies as persistent and flush sqlite. No-op on web. */
async function persistDesktopAuthCookies(): Promise<void> {
  try {
    await window.authBridge?.persistAuthCookies?.();
  } catch {
    // Best-effort — live session still works; a failed flush only risks the next quit.
  }
}

/** Step 1 of signup: send a 6-digit verification code to `email`. */
export async function sendRegisterCode(
  email: string,
): Promise<{ expiresIn: number }> {
  const payload: RegisterSendCodeBody = { email };
  const body = await api.post<EmailCodeAccepted>(
    restPath("/v1/auth/register/send-code"),
    payload,
  );
  return { expiresIn: normalizeEmailCodeExpiresIn(body?.expires_in) };
}

/** Step 2 of signup: verify the 6-digit code and create the account. */
export async function verifyRegister(
  email: string,
  code: string,
  password: string,
  displayName?: string,
): Promise<AuthUser> {
  const payload: RegisterVerifyBody = { email, code, password };
  const trimmedName = displayName?.trim();
  if (trimmedName) payload.display_name = trimmedName;
  return toUser(
    await api.post<BackendUser>(restPath("/v1/auth/register/verify"), payload),
  );
}

/** Always 202 — does not reveal whether the email is registered. */
export async function forgotPassword(email: string): Promise<void> {
  const body: PasswordForgotBody = { email };
  await api.post<EmailCodeAccepted>(restPath("/v1/auth/password/forgot"), body);
}

export async function resetPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<void> {
  const body: PasswordResetBody = {
    email,
    code,
    new_password: newPassword,
  };
  await api.post<StatusResponse>(restPath("/v1/auth/password/reset"), body);
}

/**
 * End the session: ask the server to revoke it, then drop every credential this
 * process still holds.
 */
export async function logout(): Promise<void> {
  await disablePush();
  try {
    if (isBearerAuth()) {
      const tokens = getBearerTokens();
      if (tokens) {
        await api.post("/v1/auth/token/revoke", {
          refresh_token: tokens.refresh_token,
        });
      }
    } else {
      await api.post("/v1/auth/logout");
    }
  } catch (err) {
    logEvent("warn", "auth.logout", {
      result: "server_revoke_failed",
      reason: err instanceof NetworkError ? "network" : "http",
      status: err instanceof ApiError ? err.status : undefined,
      code: err instanceof ApiError ? err.code : undefined,
    });
  } finally {
    clearBearerTokens();
    clearCsrfToken();
  }
}

/** Log out every other device; keep the caller's current family. */
export async function revokeOtherSessions(): Promise<void> {
  await api.post<StatusResponse>("/v1/auth/sessions/revoke-others");
}

/** Change the signed-in user's password (修改密码); revokes all other devices. */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await api.post("/v1/auth/change-password", {
    current_password: currentPassword,
    new_password: newPassword,
  });
}

export interface ProfileUpdate {
  displayName?: string;
}

/** Update the signed-in user's display name (昵称); returns the refreshed user. */
export async function updateProfile(update: ProfileUpdate): Promise<AuthUser> {
  const body: Record<string, unknown> = {};
  if (update.displayName !== undefined) body.display_name = update.displayName;
  return toUser(await api.patch<BackendUser>("/v1/auth/me", body));
}

/** Self-service account deletion (注销账户). */
export async function deleteAccount(password: string): Promise<void> {
  await api.delete("/v1/auth/me", { password });
}

function isOutage(err: unknown): boolean {
  return (
    err instanceof NetworkError ||
    (err instanceof ApiError && err.status >= 500)
  );
}

interface ReadinessResponse {
  status: "ready" | "not_ready";
  database: boolean;
}

/** Why `/readyz` failed — for `server_health.probe_failed`, not user copy. */
export type ReadyzFailureKind = "timeout" | "network" | "http" | "parse";

export type ReadyzDiagnosis =
  | { ok: true; duration_ms: number }
  | {
      ok: false;
      reason: string;
      kind: ReadyzFailureKind;
      duration_ms: number;
      http_status?: number;
    };

/**
 * Outage category for logs. `fallback` = `/readyz` was healthy yet the request
 * still failed, so there was no probe verdict to attribute.
 */
export type OutageKind = ReadyzFailureKind | "fallback";

/**
 * One outage, two separate facts: `reason` is the page's headline copy and goes
 * only to the UI; `kind` is the category and goes only to `desktop.jsonl`.
 * They used to share one string, which made every copy tweak a log-schema change.
 */
export type OutageDiagnosis = {
  reason: string;
  kind: OutageKind;
};

/**
 * 诊断文案即页面主句：只回答「怎么了」，不带「请稍后重试」这类操作指引。
 * 不可用页已没有独立的固定标题，自动重试行和按钮各自承担操作——所以同一句话
 * 绝不能既当状态又当原因，那两行读起来就是一句话说了两遍。
 */
const READY_UNREACHABLE = "连不上服务";
const READY_NOT_READY = "服务正在启动";
const UNAVAILABLE = "服务暂时不可用";

/** 连具体原因都拿不到时的兜底诊断，供 AuthGate / bootstrap 共用。 */
export const OUTAGE_FALLBACK_REASON = UNAVAILABLE;

function isTimeoutCause(err: unknown): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur != null; i++) {
    if (cur instanceof DOMException && cur.name === "TimeoutError") return true;
    if (cur instanceof Error && cur.name === "TimeoutError") return true;
    if (cur instanceof NetworkError) {
      cur = cur.detail;
      continue;
    }
    break;
  }
  return false;
}

export async function probeReadyz(): Promise<ReadyzDiagnosis> {
  const started = Date.now();
  const durationMs = () => Date.now() - started;
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/readyz`, {
      credentials: sessionCredentials(),
    });
    let ready: ReadinessResponse;
    try {
      ready = (await res.json()) as ReadinessResponse;
    } catch {
      return {
        ok: false,
        reason: UNAVAILABLE,
        kind: "parse",
        duration_ms: durationMs(),
        http_status: res.status,
      };
    }
    if (res.ok && ready.database) {
      return { ok: true, duration_ms: durationMs() };
    }
    return {
      ok: false,
      reason: READY_NOT_READY,
      kind: "http",
      duration_ms: durationMs(),
      http_status: res.status,
    };
  } catch (err) {
    return {
      ok: false,
      reason: READY_UNREACHABLE,
      kind: isTimeoutCause(err) ? "timeout" : "network",
      duration_ms: durationMs(),
    };
  }
}

/** `/readyz` 的判定 → 页面主句 + 日志类别；`null` 表示服务其实可达。 */
export async function diagnoseOutage(): Promise<OutageDiagnosis | null> {
  const diagnosis = await probeReadyz();
  if (diagnosis.ok) return null;
  return { reason: diagnosis.reason, kind: diagnosis.kind };
}

type DevLoginResult =
  | { kind: "ok"; user: AuthUser }
  | { kind: "skipped" }
  | { kind: "unavailable" }
  | { kind: "failed" };

async function devAutoLogin(): Promise<DevLoginResult> {
  if (!import.meta.env.DEV) return { kind: "skipped" };
  const rawEmail =
    import.meta.env.VITE_DEV_EMAIL || import.meta.env.VITE_DEV_USERNAME;
  const password = import.meta.env.VITE_DEV_PASSWORD;
  if (!rawEmail || !password) return { kind: "skipped" };
  const email = rawEmail.includes("@")
    ? rawEmail
    : `${rawEmail}@localhost.local`;
  try {
    const body = await bootstrapRequest<LoginResponse>("/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (!body.user) {
      throw new Error("登录响应缺少用户信息");
    }
    const user = toUser(body.user);
    await persistDesktopAuthCookies();
    return { kind: "ok", user };
  } catch (err) {
    if (isOutage(err)) {
      console.warn("[dev] auto-login skipped: backend unavailable", err);
      return { kind: "unavailable" };
    }
    console.warn("[dev] auto-login failed: check VITE_DEV_* credentials", err);
    return { kind: "failed" };
  }
}

export type BootstrapResult =
  | { kind: "authenticated"; user: AuthUser }
  | { kind: "unauthenticated" }
  | { kind: "unavailable"; reason: string };

type BootstrapOutcome =
  | "me_ok"
  | "refreshed"
  | "dev_auto_login"
  | "logged_out"
  | "outage";

function logBootstrap(
  outcome: BootstrapOutcome,
  fields?: Record<string, unknown>,
): void {
  logEvent(outcome === "outage" ? "warn" : "info", "auth.bootstrap", {
    result: outcome,
    ...fields,
  });
}

/** 探不到原因（`/readyz` 健康但这条请求还是失败）时的兜底诊断。 */
function outageOrFallback(d: OutageDiagnosis | null): OutageDiagnosis {
  return d ?? { reason: OUTAGE_FALLBACK_REASON, kind: "fallback" };
}

export async function bootstrapAuth(): Promise<BootstrapResult> {
  if (isBearerAuth()) {
    await hydrateBearerTokens();
  }
  try {
    const user = await bootstrapFetchMe();
    logBootstrap("me_ok");
    void persistDesktopAuthCookies();
    return { kind: "authenticated", user };
  } catch (err) {
    if (isOutage(err)) {
      const outage = outageOrFallback(await diagnoseOutage());
      logBootstrap("outage", { stage: "me", kind: outage.kind });
      return { kind: "unavailable", reason: outage.reason };
    }
  }

  try {
    const outcome = await tryRefresh();
    if (outcome === "renewed") {
      const user = await bootstrapFetchMe();
      logBootstrap("refreshed");
      return { kind: "authenticated", user };
    }
    if (outcome === "transient") {
      const outage = outageOrFallback(await diagnoseOutage());
      logBootstrap("outage", { stage: "refresh", kind: outage.kind });
      return { kind: "unavailable", reason: outage.reason };
    }
  } catch (err) {
    if (isOutage(err)) {
      const outage = outageOrFallback(await diagnoseOutage());
      logBootstrap("outage", { stage: "refresh", kind: outage.kind });
      return { kind: "unavailable", reason: outage.reason };
    }
  }

  const dev = await devAutoLogin();
  if (dev.kind === "ok") {
    logBootstrap("dev_auto_login");
    return { kind: "authenticated", user: dev.user };
  }

  const outage = await diagnoseOutage();
  if (outage) {
    logBootstrap("outage", { stage: "final", kind: outage.kind });
    return { kind: "unavailable", reason: outage.reason };
  }
  logBootstrap("logged_out");
  return { kind: "unauthenticated" };
}
