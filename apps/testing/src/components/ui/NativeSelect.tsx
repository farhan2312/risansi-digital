import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** A native <select> dressed like the shadcn Input, for react-hook-form's register(): it keeps the
 * browser's own picker (good on phones) and works with `{...register("x")}` directly. */
const NativeSelect = ({ className, wrapperClassName, ...props }: ComponentProps<"select"> & { wrapperClassName?: string }) => (
  <div className={cn("relative", wrapperClassName)}>
    <select
      data-slot="native-select"
      className={cn(
        "h-9 w-full min-w-0 cursor-pointer appearance-none rounded-md border border-input bg-card dark:bg-input/30 py-1 pr-8 pl-3 text-sm text-foreground shadow-xs transition-[color,box-shadow] outline-none",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20",
        // Options inside an <optgroup> too, so a grouped list reads right in dark mode.
        "[&_option]:bg-card [&_option]:text-foreground [&_optgroup]:bg-card [&_optgroup]:text-muted-foreground",
        className
      )}
      {...props}
    />
    <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
  </div>
);

export default NativeSelect;
