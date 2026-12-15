import { cn } from "@/lib/utils";
import {
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
  forwardRef,
} from "react";

/** Keyboard ring + mouse border — L2 层叠与焦点. */
export const fieldFocusClass =
  "transition-colors focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20";

/** Shared form-control surface (border + radius + focus ring) — also the base
 *  for `Select`, so every text-ish field reads identically. */
export const fieldSurfaceClass = `rounded-lg border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground ${fieldFocusClass} disabled:opacity-40`;

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(fieldSurfaceClass, "h-9 w-full px-3", className)}
      {...props}
    />
  );
});

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        fieldSurfaceClass,
        "w-full resize-none px-3 py-2 text-sm leading-relaxed",
        className,
      )}
      {...props}
    />
  );
});
