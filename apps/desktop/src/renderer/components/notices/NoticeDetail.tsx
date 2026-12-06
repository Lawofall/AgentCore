import {
  noticeSeverityTone,
  openNoticeCta,
} from "@/components/layout/ProductNoticeBanner";
import { Button, IconButton } from "@/components/ui";
import { statusChip } from "@/components/ui/tone-presets";
import { cn } from "@/lib/utils";
import { useProductNoticesStore } from "@/stores/productNotices";
import { ArrowLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  noticeSeverityLabel,
  noticeTimeLabel,
  optionalString,
} from "./noticeDisplay";

/**
 * Full-page notice detail (`/notifications/:noticeId`).
 *
 * Reads the already-polled inbox — a notice is either there or it is gone
 * (archived / expired), and saying so is more honest than a spinner that never
 * resolves. Nothing is fetched per notice; the list is the same source.
 */
export function NoticeDetail({ noticeId }: { noticeId: string }) {
  const navigate = useNavigate();
  const inbox = useProductNoticesStore((s) => s.inbox);
  const loading = useProductNoticesStore((s) => s.loading);
  const notice = inbox.find((n) => n.id === noticeId) ?? null;

  const tone = noticeSeverityTone(notice?.severity ?? "normal");
  const time = notice ? noticeTimeLabel(notice) : null;
  const coverUrl = notice ? optionalString(notice.cover_url) : null;
  const ctaLabel = notice ? optionalString(notice.cta_label) : null;
  const ctaUrl = notice ? optionalString(notice.cta_url) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <IconButton
          size="sm"
          aria-label="返回通知"
          onClick={() => navigate("/notifications")}
        >
          <ArrowLeft size={16} />
        </IconButton>
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          公告详情
        </h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!notice ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {loading ? "加载中…" : "这条公告已下线（过期或已归档）"}
          </p>
        ) : (
          <article className="mx-auto w-full max-w-2xl px-4 py-4">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt=""
                className="mb-4 aspect-[2/1] w-full rounded-xl object-cover"
              />
            ) : (
              <div
                className={cn(
                  "mb-4 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
                  statusChip[tone],
                )}
              >
                <span className="font-medium">
                  {noticeSeverityLabel(notice.severity)}
                </span>
                {time ? (
                  <span className="tabular-nums opacity-90">{time}</span>
                ) : null}
              </div>
            )}

            <h1 className="text-xl font-semibold text-foreground">
              {notice.title}
            </h1>
            {coverUrl && time ? (
              <p className="mt-1 text-xs text-muted-foreground">{time}</p>
            ) : null}

            {notice.body ? (
              <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                {notice.body}
              </p>
            ) : null}

            {ctaLabel && ctaUrl ? (
              <div className="mt-6">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openNoticeCta(ctaUrl, navigate)}
                >
                  {ctaLabel}
                </Button>
              </div>
            ) : null}
          </article>
        )}
      </div>
    </div>
  );
}
