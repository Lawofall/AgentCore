/** Admin login identity field: the account email (the only login identifier). */
export function isLikelyEmail(value: string): boolean {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function emailFieldError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "请输入邮箱";
  return isLikelyEmail(trimmed) ? null : "请输入有效邮箱";
}

export function passwordFieldError(value: string): string | null {
  if (!value) return "请输入密码";
  return null;
}