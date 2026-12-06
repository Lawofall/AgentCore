import { NoticeCard } from "@/components/notices/NoticeCard";
import { NoticeDetail } from "@/components/notices/NoticeDetail";
import { EmptyHint } from "@/components/ui";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import { cn } from "@/lib/utils";
import { useProductNoticesStore } from "@/stores/productNotices";
import { BellOff, Megaphone } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";

/**
 * 通知 page — the inbox half of the product-notice system (`product_notices`).
 *
 * Wide: list + detail side by side. Narrow: list, then detail (`/notifications/:id`).
 * Banner / modal surfaces keep living at the app shell; this page is where a
 * notice that scrolled away can still be found.
 *
 * This replaced the 消息 (IM) page. There is no chat, no contacts, no people
 * directory: 人↔人 chatting belongs in the tool the user already has open.
 */
export function NotificationsPage() {
  const { noticeId } = useParams<{ noticeId?: string }>();
  const { isNarrow } = useNarrowLayoutState();
  const navigate = useNavigate();
  const inbox = useProductNoticesStore((s) => s.inbox);
  const loading = useProductNoticesStore((s) => s.loading);

  const showDetail = Boolean(noticeId);

  return (
    <div className="flex h-full w-full">
      <section
        className={cn(
          "flex min-h-0 min-w-0 flex-col border-r border-border",
          isNarrow
            ? showDetail
              ? "hidden"
              : "w-full border-r-0"
            : "w-[22rem] shrink-0",
        )}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
          <Megaphone size={16} className="text-muted-foreground" />
          <h1 className="text-sm font-medium text-foreground">通知</h1>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {inbox.length === 0 ? (
            <EmptyHint
              inline
              icon={<BellOff size={26} className="text-muted-foreground/40" />}
              title={loading ? "加载中…" : "暂无通知"}
            />
          ) : (
            <ul className="space-y-2">
              {inbox.map((notice) => (
                <li key={notice.id}>
                  <button
                    type="button"
                    aria-label={notice.title}
                    onClick={() =>
                      navigate(
                        `/notifications/${encodeURIComponent(notice.id)}`,
                      )
                    }
                    className={cn(
                      "block w-full text-left",
                      notice.dismissed && "opacity-70",
                    )}
                  >
                    <NoticeCard notice={notice} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {(!isNarrow || showDetail) && (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {noticeId ? (
            <NoticeDetail noticeId={noticeId} />
          ) : (
            <EmptyHint
              inline
              icon={
                <Megaphone size={28} className="text-muted-foreground/40" />
              }
              title="选择一条通知查看全文"
            />
          )}
        </section>
      )}
    </div>
  );
}
