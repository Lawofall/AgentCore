import { Button, IconButton } from "@/components/ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type StatusTone,
  statusAccentText,
  statusChip,
} from "@/components/ui/tone-presets";
import { cn } from "@/lib/utils";
import type { ActiveNotice } from "@/services/notices";
import { useProductNoticesStore } from "@/stores/productNotices";
import { Info, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

/** Map notice severity → tone-presets (no hardcoded hex / warning slot). */
export function noticeSeverityTone(severity: string): StatusTone {
  switch (severity) {
    case "critical":
    case "high":
      return "primary";
    default:
      return "muted";
  }
}

/** http(s) → system browser; in-app `#/…` or `/…` path → navigate. */
export function openNoticeCta(
  url: string,
  navigate: (to: string) => void,
): void {
  const trimmed = url.trim();
  if (!trimmed) return;
  // Hash-router deep links from ops CTA (e.g. `#/more/providers`).
  if (trimmed.startsWith("#/")) {
    navigate(trimmed.slice(1));
    return;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    navigate(trimmed);
    return;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    window.open(trimmed, "_blank", "noopener,noreferrer");
  }
}

/**
 * Product notice banner under the title bar.
 * Store already picks ≤1 banner; critical/high/normal use tone-presets.
 * When the banner has a non-empty `body`, offers an inline read-only detail
 * dialog (closing it leaves the banner in place; dismissing stays on ×).
 */
export function ProductNoticeBanner() {
  const navigate = useNavigate();
  const banner = useProductNoticesStore((s) => s.banner);
  const dismiss = useProductNoticesStore((s) => s.dismiss);
  const [detailOpen, setDetailOpen] = useState(false);

  const bannerId = banner?.id ?? null;
  useEffect(() => {
    void bannerId;
    setDetailOpen(false);
  }, [bannerId]);

  if (!banner) return null;

  const hasBody = banner.body.trim().length > 0;

  return (
    <>
      <NoticeBannerRow
        notice={banner}
        hasBody={hasBody}
        onOpenDetail={() => setDetailOpen(true)}
        onDismiss={dismiss}
        navigate={navigate}
      />
      {hasBody ? (
        <BannerDetailDialog
          notice={banner}
          open={detailOpen}
          onOpenChange={setDetailOpen}
          navigate={navigate}
        />
      ) : null}
    </>
  );
}

function NoticeBannerRow({
  notice,
  hasBody,
  onOpenDetail,
  onDismiss,
  navigate,
}: {
  notice: ActiveNotice;
  hasBody: boolean;
  onOpenDetail: () => void;
  onDismiss: (id: string) => Promise<void>;
  navigate: (to: string) => void;
}) {
  const tone = noticeSeverityTone(notice.severity);

  return (
    // biome-ignore lint/a11y/useSemanticElements: 内嵌详情 / CTA / 关闭按钮，<output> 语义不符——保留 aria live 容器。
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2 border-b px-3 py-2 text-sm",
        statusChip[tone],
      )}
    >
      <Info size={15} className={cn("shrink-0", statusAccentText[tone])} />
      <span className="min-w-0 flex-1 text-foreground">{notice.title}</span>
      {hasBody ? (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={onOpenDetail}
        >
          查看详情
        </Button>
      ) : null}
      {notice.cta_label && notice.cta_url ? (
        <Button
          variant="primary"
          size="sm"
          className="shrink-0"
          onClick={() => {
            const url = notice.cta_url;
            if (url) openNoticeCta(url, navigate);
          }}
        >
          {notice.cta_label}
        </Button>
      ) : null}
      {/* Banner always closable (industry default). once → server dismiss; never → session snooze. */}
      <IconButton
        onClick={() => void onDismiss(notice.id)}
        aria-label="关闭公告"
        className="text-muted-foreground hover:bg-transparent hover:text-foreground"
      >
        <X size={14} />
      </IconButton>
    </div>
  );
}

function BannerDetailDialog({
  notice,
  open,
  onOpenChange,
  navigate,
}: {
  notice: ActiveNotice;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  navigate: (to: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="md"
        className="flex max-h-[min(80vh,36rem)] flex-col gap-0 p-0"
        showClose
      >
        <DialogHeader className="pr-10">
          <DialogTitle>{notice.title}</DialogTitle>
        </DialogHeader>

        <DialogBody className="flex-1 pb-2">
          <DialogDescription asChild>
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">
              {notice.body}
            </p>
          </DialogDescription>
        </DialogBody>

        <DialogFooter>
          <Button
            variant="outline"
            size="md"
            onClick={() => onOpenChange(false)}
          >
            知道了
          </Button>
          {notice.cta_label && notice.cta_url ? (
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                onOpenChange(false);
                const url = notice.cta_url;
                if (url) openNoticeCta(url, navigate);
              }}
            >
              {notice.cta_label}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
