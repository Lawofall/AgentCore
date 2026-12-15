import { useCallback, useEffect, useState } from "react";

/** 6-digit email OTP. Matches the register / password-reset verify contracts. */
export const EMAIL_CODE_LENGTH = 6;
export const RESEND_COOLDOWN_SEC = 60;
/** Fallback when send-code omits or returns an invalid `expires_in` (matches server default). */
export const DEFAULT_EMAIL_CODE_TTL_SEC = 600;
export const MIN_PASSWORD_LENGTH = 8;

export function isLikelyEmail(value: string): boolean {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function normalizeEmailCode(value: string): string {
  return value.replace(/\D/g, "").slice(0, EMAIL_CODE_LENGTH);
}

export function emailFieldError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "请输入邮箱";
  return isLikelyEmail(trimmed) ? null : "请输入有效邮箱";
}

export function passwordFieldError(
  value: string,
  minLength: number,
  emptyMessage = "请输入密码",
): string | null {
  if (!value) return emptyMessage;
  if (value.length < minLength) return `密码至少 ${minLength} 位`;
  return null;
}

export function emailCodeError(value: string): string | null {
  if (value.length === EMAIL_CODE_LENGTH) return null;
  return "请输入 6 位验证码";
}

export function normalizeEmailCodeExpiresIn(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  return DEFAULT_EMAIL_CODE_TTL_SEC;
}

function round1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function emailCodeValidityWindow(seconds: number): string {
  if (seconds < 60) return `${round1(seconds)} 秒`;
  if (seconds < 3600) return `${round1(seconds / 60)} 分钟`;
  return `${round1(seconds / 3600)} 小时`;
}

/** Combined send-code success line: prefix + existing TTL window (分/秒/时). */
export function formatEmailCodeSentNotice(
  seconds: number,
  resent = false,
): string {
  const window = emailCodeValidityWindow(normalizeEmailCodeExpiresIn(seconds));
  return resent
    ? `已重新发送验证码，${window}内有效`
    : `已发送验证码，${window}内有效`;
}

export function useResendCountdown(seconds = RESEND_COOLDOWN_SEC) {
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (left <= 0) return;
    const id = window.setInterval(() => {
      setLeft((n) => (n <= 1 ? 0 : n - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [left]);

  const start = useCallback(() => setLeft(seconds), [seconds]);

  return { left, start, canResend: left === 0 };
}
