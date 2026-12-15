import { PreviewObstruct } from "@/components/ui/preview-obstruct";
import { cn } from "@/lib/utils";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";

/**
 * Right-click context-menu primitives over Radix — pointer positioning, roving
 * focus, type-ahead, outside-click and Esc dismissal are handled for us; we only
 * supply tokenised chrome (matches `dropdown-menu.tsx` so menus look identical
 * regardless of how they're triggered, including hug width
 * `min-w-36 max-w-64`). Wrap the right-clickable surface with
 * `ContextMenuTrigger` (`asChild`) and put items in `ContextMenuContent`.
 */
export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
export const ContextMenuGroup = ContextMenuPrimitive.Group;
export const ContextMenuSub = ContextMenuPrimitive.Sub;

export function ContextMenuContent({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <>
      {/* 右键菜单打开 → 让内嵌预览的原生视图让位隐藏（否则会盖住本菜单）。单独入一个 Portal：
          MenuPortal 不做 Children.map，同一 Portal 塞多个子节点会落进同一个 asChild Slot 报错。 */}
      <ContextMenuPrimitive.Portal>
        <PreviewObstruct />
      </ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content
          className={cn(
            "z-50 min-w-36 max-w-64 overflow-hidden rounded-lg border border-border bg-popover py-1 text-popover-foreground shadow-overlay",
            "data-[state=open]:animate-dropdown-in",
            className,
          )}
          {...props}
        />
      </ContextMenuPrimitive.Portal>
    </>
  );
}

/**
 * A submenu row. Radix opens it on hover, on ArrowRight, and on click/tap, so
 * 一级菜单只留高频项、低频动作收进子菜单时用它——不多一次点击就够不到的
 * 场合（触控）也走 click。
 */
export function ContextMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
  return (
    <ContextMenuPrimitive.SubTrigger
      className={cn(
        "flex w-full min-w-0 cursor-default select-none items-center gap-2 px-3 py-1.5 text-left text-sm outline-none transition-colors",
        "focus:bg-accent data-[highlighted]:bg-accent data-[state=open]:bg-accent",
        "focus:text-accent-foreground data-[highlighted]:text-accent-foreground data-[state=open]:text-accent-foreground",
        "data-[disabled]:pointer-events-none data-[disabled]:text-muted-foreground/60",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight
        size={14}
        className="ml-auto shrink-0 text-muted-foreground"
      />
    </ContextMenuPrimitive.SubTrigger>
  );
}

/**
 * 子菜单面板。Radix 自己建 Portal / collision，故这里只给 chrome；遮住内嵌预览由父菜单
 * 的 Content 负责（父菜单已经开着，子菜单不改变遮挡状态）。
 */
export function ContextMenuSubContent({
  className,
  sideOffset = 4,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.SubContent
      sideOffset={sideOffset}
      className={cn(
        "z-50 min-w-36 max-w-64 overflow-hidden rounded-lg border border-border bg-popover py-1 text-popover-foreground shadow-overlay",
        "data-[state=open]:animate-dropdown-in",
        className,
      )}
      {...props}
    />
  );
}

interface ContextMenuItemProps
  extends ComponentProps<typeof ContextMenuPrimitive.Item> {
  /** `danger` tints the row destructive (e.g. delete). */
  variant?: "default" | "danger";
}

export function ContextMenuItem({
  className,
  variant = "default",
  ...props
}: ContextMenuItemProps) {
  return (
    <ContextMenuPrimitive.Item
      className={cn(
        "flex w-full min-w-0 cursor-default select-none items-center gap-2 px-3 py-1.5 text-left text-sm outline-none transition-colors",
        "focus:bg-accent data-[highlighted]:bg-accent",
        variant === "danger"
          ? "text-destructive focus:text-destructive data-[highlighted]:text-destructive"
          : "focus:text-accent-foreground data-[highlighted]:text-accent-foreground",
        "data-[disabled]:pointer-events-none data-[disabled]:text-muted-foreground/60",
        className,
      )}
      {...props}
    />
  );
}

export function ContextMenuLabel({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Label>) {
  return (
    <ContextMenuPrimitive.Label
      className={cn(
        "px-3 pb-1 pt-1.5 text-xs font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      className={cn("my-1 h-px bg-border", className)}
      {...props}
    />
  );
}
