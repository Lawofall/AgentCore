import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { type InputHTMLAttributes, forwardRef } from "react";

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  checked?: boolean;
}

/**
 * Unified L2 checkbox control — replaces raw browser `<input type="checkbox">`
 * across forms and dialogs while preserving native keyboard & label semantics.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox({ className, checked, disabled, ...props }, ref) {
    return (
      <span
        className={cn(
          "relative inline-flex size-4 shrink-0 items-center justify-center",
          disabled && "opacity-40",
          className,
        )}
      >
        <input
          ref={ref}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          {...props}
        />
        <span
          aria-hidden
          className={cn(
            "pointer-events-none flex size-4 items-center justify-center rounded-lg border transition-colors duration-fast",
            "peer-focus-visible:ring-2 peer-focus-visible:ring-primary/30",
            checked
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background text-transparent",
          )}
        >
          <Check size={11} strokeWidth={2.75} />
        </span>
      </span>
    );
  },
);
