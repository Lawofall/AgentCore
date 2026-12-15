import { cn } from "@/lib/utils";
import type { HTMLAttributes, ReactNode } from "react";

/**
 * Vertical rhythm for a settings subpage body: the gap below `PageHeader`
 * plus one uniform 24px (`space-y-6`) gap between sections.
 */
export function SettingsStack({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mt-6 space-y-6", className)} {...props} />;
}

/** Kept for call-site compatibility; all section headings now share one unified scale. */
export type SettingsSectionTitleSize = "sm" | "base";
export type SettingsSectionTone = "default" | "danger";

const titleToneClass: Record<SettingsSectionTone, string> = {
  default: "text-muted-foreground",
  danger: "text-destructive",
};

export interface SettingsSectionProps {
  /** Omit when the page header already names the block (action-only toolbar). */
  title?: ReactNode;
  /** Optional. Default omit. Only a constraint that changes the next click. */
  description?: ReactNode;
  /** Top-right slot: a section-level action (新建 / 全部打开 / 合计). */
  action?: ReactNode;
  titleSize?: SettingsSectionTitleSize;
  /** `danger` tints the heading for irreversible blocks (危险区域). */
  tone?: SettingsSectionTone;
  /** Top hairline under the section header + `divide-y` between flat rows (Linear style). */
  divided?: boolean;
  /** Legacy hairline above the section. Prefer `divided` for flat lists. */
  divider?: boolean;
  /** Extra classes on the content wrapper. */
  contentClassName?: string;
  className?: string;
  children?: ReactNode;
}

/**
 * One titled block of a settings subpage — zero-card flat flow by default.
 * Heading is locked to a single muted caption scale (`text-xs font-medium`),
 * separated from flat setting rows by a crisp 1px hairline when `divided` is set.
 */
export function SettingsSection({
  title,
  description,
  action,
  tone = "default",
  divided = false,
  divider = false,
  contentClassName,
  className,
  children,
}: SettingsSectionProps) {
  const hasTitle = title != null && title !== "";
  const hasHeader = hasTitle || Boolean(description) || Boolean(action);
  return (
    <section
      className={cn(divider && "border-t border-border pt-6", className)}
    >
      {hasHeader ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {hasTitle ? (
              <h2
                className={cn("text-xs font-medium", titleToneClass[tone])}
              >
                {title}
              </h2>
            ) : null}
            {description && (
              <p className="mt-1 text-xs text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      ) : null}
      {children && (
        <div
          className={cn(
            hasHeader && (divided ? "mt-2" : "mt-3"),
            divided && "divide-y divide-border border-t border-border",
            contentClassName,
          )}
        >
          {children}
        </div>
      )}
    </section>
  );
}
