import {
  noticeSeverityTone,
  openNoticeCta,
} from "@/components/layout/ProductNoticeBanner";
import { Button } from "@/components/ui";
import { statusChip, textLinkPrimary } from "@/components/ui/tone-presets";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { ActiveNotice } from "@/services/notices";
import { useNavigate } from "react-router-dom";
import {
  noticeSeverityLabel,
  noticeTimeLabel,
  optionalString,
  serviceBodyNeedsDetail,
} from "./noticeDisplay";

/** Severity strip used when there is no cover. */
function SeverityTopBar({ notice }: { notice: ActiveNotice }) {
  const tone = noticeSeverityTone(notice.severity);
  const time = noticeTimeLabel(notice);
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs",
        statusChip[tone],
      )}
    >
      <span className="font-medium">
        {noticeSeverityLabel(notice.severity)}
      </span>
      {time ? (
        <SimpleTooltip label={time}>
          <span className="cursor-default tabular-nums opacity-90">
            {new Date(notice.published_at as string).toLocaleDateString()}
          </span>
        </SimpleTooltip>
      ) : null}
    </div>
  );
}

function NoticeCta({ label, url }: { label: string; url: string }) {
  const navigate = useNavigate();
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={() => openNoticeCta(url, navigate)}
    >
      {label}
    </Button>
  );
}

function DetailLink({ noticeId, label }: { noticeId: string; label: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={textLinkPrimary}
      onClick={() => navigate(`/notifications/${encodeURIComponent(noticeId)}`)}
    >
      {label}
    </button>
  );
}

/**
 * One notice as it appears in the 通知 inbox: `article` (cover + summary + 阅读全文)
 * or `service` (compact body + optional CTA).
 */
export function NoticeCard({ notice }: { notice: ActiveNotice }) {
  const template = notice.card_template === "article" ? "article" : "service";
  const ctaLabel = optionalString(notice.cta_label);
  const ctaUrl = optionalString(notice.cta_url);
  const coverUrl = optionalString(notice.cover_url);
  const summary = optionalString(notice.summary);
  const time = noticeTimeLabel(notice);

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-border/80">
      {template === "article" ? (
        <>
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="aspect-[2/1] w-full object-cover"
            />
          ) : (
            <SeverityTopBar notice={notice} />
          )}
          <div className="px-4 py-3">
            <h3 className="text-sm font-medium text-foreground">
              {notice.title}
            </h3>
            {summary ? (
              <p className="mt-1.5 line-clamp-3 text-sm text-muted-foreground">
                {summary}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <DetailLink noticeId={notice.id} label="阅读全文" />
              {coverUrl && time ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {time}
                </span>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <>
          <SeverityTopBar notice={notice} />
          <div className="px-4 py-3">
            <h3 className="text-sm font-medium text-foreground">
              {notice.title}
            </h3>
            {notice.body ? (
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
                {notice.body}
              </p>
            ) : null}
            {(ctaLabel && ctaUrl) || serviceBodyNeedsDetail(notice.body) ? (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {ctaLabel && ctaUrl ? (
                  <NoticeCta label={ctaLabel} url={ctaUrl} />
                ) : null}
                {serviceBodyNeedsDetail(notice.body) ? (
                  <DetailLink noticeId={notice.id} label="完整说明" />
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </article>
  );
}
