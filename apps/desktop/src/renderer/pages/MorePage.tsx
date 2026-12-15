import { NarrowBackHeader } from "@/components/layout/NarrowBackHeader";
import { NarrowMenuButton } from "@/components/layout/NarrowMenuButton";
import { SectionLabel, SurfaceNavLink, SurfaceRowButton } from "@/components/ui";
import { APP_PATHS } from "@/lib/appPaths";
import { useNarrowLayoutState } from "@/lib/narrowLayout";
import { NARROW_HIDDEN_SETTINGS_PATHS } from "@/lib/narrowProduct";
import { cn } from "@/lib/utils";
import { getLegalDoc } from "@/pages/legal/content";
import {
  ArrowLeft,
  BookOpen,
  Box,
  Gauge,
  Globe,
  Info,
  Keyboard,
  type LucideIcon,
  Radio,
  SlidersHorizontal,
  Unplug,
  UserCog,
} from "lucide-react";
import { useRef } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

interface NavItem {
  icon: LucideIcon;
  label: string;
  path: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

// 宽屏能力在工具箱，窄屏设置里保留「能力」。模型名单与服务商接入共用一页。
// 旧 /more/feedback 书签见 router 重定向。
// 「外观」→「通用」（主题 / 字号 / 缩放 / 发送 / 系统通知 + 原本藏在关于页的诊断类开关）；旧路径见 router 重定向。
// Opening /more 宽屏落点见 MoreIndexRedirect；窄屏 /more 是设置列表，不重定向。
// 设定（画像 / 偏好 / 规则）在「文件」页，不设设置子页。
// 新会话边界：权限徽章里人选的那档（无设置子页；不标「默认」）。
// 产品公告走顶栏 Banner 与登录弹窗（notices/active），不设公告收件箱页。
const NAV_GROUPS: NavGroup[] = [
  {
    label: "账户",
    items: [
      { icon: UserCog, label: "账户设置", path: "/more/account" },
      { icon: Gauge, label: "用量", path: "/more/usage" },
    ],
  },
  {
    label: "工作空间",
    items: [
      {
        icon: BookOpen,
        label: "共享记忆",
        path: APP_PATHS.more.knowledge,
      },
      { icon: Radio, label: "环境信封", path: APP_PATHS.more.envelope },
    ],
  },
  {
    label: "连接",
    items: [
      { icon: Box, label: "模型与服务商", path: APP_PATHS.more.models },
      { icon: Globe, label: "联网搜索", path: APP_PATHS.more.search },
      { icon: Unplug, label: "MCP 服务", path: APP_PATHS.more.mcp },
    ],
  },
  {
    label: "偏好",
    items: [
      { icon: SlidersHorizontal, label: "通用", path: APP_PATHS.more.general },
      { icon: Keyboard, label: "快捷键", path: APP_PATHS.more.shortcuts },
      { icon: Info, label: "关于", path: APP_PATHS.more.about },
    ],
  },
];

/** 窄屏不上：Git 本机凭据、快捷键。通用露出字号与发送方式。联网搜索单独一页，窄屏仍在。权威 → 前端技术 §五。 */

function visibleGroups(narrow: boolean): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => !narrow || !NARROW_HIDDEN_SETTINGS_PATHS.has(item.path),
    ),
  })).filter((group) => group.items.length > 0);
}

function MoreNav({ groups }: { groups: NavGroup[] }) {
  return (
    <nav className="flex h-full min-w-0 flex-1 flex-col overflow-y-auto bg-background py-4">
      <div className="space-y-4 px-2">
        {groups.map((group) => (
          <div key={group.label}>
            <SectionLabel className="px-3 pb-1">{group.label}</SectionLabel>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavRow key={item.path} item={item} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </nav>
  );
}

function titleForPath(pathname: string, groups: NavGroup[]): string {
  const legalMatch = /^\/more\/legal\/([^/]+)/.exec(pathname);
  if (legalMatch) {
    const doc = getLegalDoc(legalMatch[1]);
    if (doc) return doc.title;
  }
  const items = groups.flatMap((g) => g.items);
  const exact = items.find((i) => i.path === pathname);
  if (exact) return exact.label;
  const prefix = items.find((i) => pathname.startsWith(`${i.path}/`));
  return prefix?.label ?? "设置";
}

export function MorePage() {
  const { isNarrow } = useNarrowLayoutState();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const groups = visibleGroups(isNarrow);
  const isIndex = pathname === "/more";
  const initialFrom = (state as { from?: unknown } | null)?.from;
  const returnToRef = useRef<string>(
    typeof initialFrom === "string" && !initialFrom.startsWith("/more")
      ? initialFrom
      : "/",
  );
  const isWideContent = pathname.startsWith("/more/usage");

  if (isNarrow) {
    if (isIndex) {
      return (
        <div className="flex h-full w-full flex-col">
          <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-card px-2 pt-[env(safe-area-inset-top)]">
            <NarrowMenuButton />
            <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium">
              设置
            </h1>
          </header>
          <MoreNav groups={groups} />
        </div>
      );
    }
    return (
      <div className="flex h-full w-full flex-col">
        <NarrowBackHeader
          title={titleForPath(pathname, NAV_GROUPS)}
          onBack={() => navigate("/more")}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-2xl px-4 py-6">
            <Outlet />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full bg-background">
      {/* Single settings sidebar (replaces main workspace sidebar on desktop) */}
      <aside
        className="flex w-[220px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
        style={{ backgroundImage: "var(--sidebar-gradient)" }}
      >
        <div className="shrink-0 px-2 pb-2 pt-3">
          <SurfaceRowButton
            variant="sidebar"
            onClick={() => navigate(returnToRef.current)}
            className="gap-2 text-sidebar-foreground"
          >
            <ArrowLeft size={15} className="shrink-0 text-sidebar-muted" />
            <span className="truncate font-medium">返回应用</span>
          </SurfaceRowButton>
        </div>
        <div className="mx-3 shrink-0 border-t border-sidebar-border" />
        <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto py-3">
          <div className="space-y-4 px-2">
            {groups.map((group) => (
              <div key={group.label}>
                <SectionLabel className="px-3 pb-1 text-sidebar-muted">
                  {group.label}
                </SectionLabel>
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <NavRow key={item.path} item={item} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>
      </aside>

      {/* Centered reading column (Linear / Apple settings rhythm) */}
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            "mx-auto w-full px-6 py-6 md:px-10",
            isWideContent ? "max-w-3xl" : "max-w-2xl",
          )}
        >
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** One grouped nav row. */
function NavRow({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <SurfaceNavLink to={item.path} className="relative">
      <Icon size={16} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
    </SurfaceNavLink>
  );
}
