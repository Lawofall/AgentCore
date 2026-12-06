/**
 * Product notice presentation (通知页): severity labels + the one rule for when a
 * service notice needs a 「完整说明」 escape hatch.
 *
 * Cards render `ActiveNotice` directly — `product_notices` is the single source of
 * truth for banner / modal / inbox. There is no chat-message copy to reconcile.
 */

import type { ActiveNotice } from "@/services/notices";

export const SEVERITY_LABEL: Record<string, string> = {
  critical: "紧急",
  high: "重要",
  normal: "一般",
};

/** Body longer than this offers 「完整说明」 without forcing a tap on short ops notices. */
export const SERVICE_DETAIL_BODY_CHARS = 280;

export function serviceBodyNeedsDetail(body: string): boolean {
  return body.length > SERVICE_DETAIL_BODY_CHARS;
}

/** Normalize a notice for display (empty strings → null). */
export function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function noticeSeverityLabel(severity: string): string {
  return SEVERITY_LABEL[severity] ?? severity;
}

export function noticeTimeLabel(
  notice: Pick<ActiveNotice, "published_at">,
): string | null {
  return notice.published_at
    ? new Date(notice.published_at).toLocaleString()
    : null;
}
