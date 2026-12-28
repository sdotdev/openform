import type { ReactNode } from "react";

/** One problem: a few words, one main action, and the rest behind "More". */
export function Issue({
  title,
  under,
  show,
  action,
  children,
}: {
  title: string;
  under: string;
  /** A key that lights its pieces in the 3D view. */
  show: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="grid gap-2 rounded-xl bg-muted/50 p-3">
      <div className="flex items-start gap-2">
        <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-status-clash" />
        <div className="min-w-0 flex-1">
          <p className="font-medium break-words">{title}</p>
          {under && <p className="truncate text-xs text-muted-foreground">{under}</p>}
        </div>
        {show}
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-4">
        {action}
        <details className="group min-w-0 text-xs text-muted-foreground open:basis-full">
          <summary className="cursor-pointer select-none">More</summary>
          <div className="mt-2 grid justify-items-start gap-2">{children}</div>
        </details>
      </div>
    </li>
  );
}
