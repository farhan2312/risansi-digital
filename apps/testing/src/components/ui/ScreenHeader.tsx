import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface ScreenHeaderProps {
  /** Small line above the title (a section name or today's date). */
  eyebrow?: ReactNode;
  eyebrowIcon?: LucideIcon;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Buttons on the right. */
  actions?: ReactNode;
}

/** The title block at the top of a screen built with shadcn: same look as the Dashboard's greeting. */
const ScreenHeader = ({ eyebrow, eyebrowIcon: EyebrowIcon, title, subtitle, actions }: ScreenHeaderProps) => (
  <div className="flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0">
      {eyebrow && (
        <p className="m-0 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {EyebrowIcon && <EyebrowIcon className="size-3.5" aria-hidden="true" />}
          {eyebrow}
        </p>
      )}
      <h1 className="mt-1.5 mb-0 text-2xl font-bold tracking-tight text-text-h">{title}</h1>
      {subtitle && <p className="mt-1 mb-0 text-sm text-muted-foreground">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export default ScreenHeader;
