import { SurfaceRowButton } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { useUserStore } from "@/stores/user";
import { Settings } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

/** Bottom-of-sidebar account & settings entry. Clicking it opens 设置 (/more). */
export function UserMenu({
  collapsed,
  onDismiss,
}: {
  collapsed: boolean;
  onDismiss?: () => void;
}) {
  const profile = useUserStore((s) => s.profile);
  const authUser = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const displayName =
    authUser?.displayName || authUser?.email || profile.displayName;
  const initials = displayName.charAt(0).toUpperCase();

  const goSettings = () => {
    navigate("/more", {
      state: pathname.startsWith("/more") ? undefined : { from: pathname },
    });
    onDismiss?.();
  };

  const avatar = (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-sm font-medium text-sidebar-accent-foreground">
      {initials}
    </span>
  );

  return (
    <div className="shrink-0 p-2">
      <SurfaceRowButton
        aria-label="打开设置"
        title={`${displayName} · 设置`}
        className={cn(
          "touch-row gap-3 px-2 text-left",
          collapsed && "justify-center px-0",
        )}
        onClick={goSettings}
      >
        {avatar}
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate">{displayName}</span>
            <Settings
              size={15}
              className="shrink-0 text-sidebar-muted"
              aria-hidden
            />
          </>
        )}
      </SurfaceRowButton>
    </div>
  );
}
