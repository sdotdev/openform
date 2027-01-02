import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import { type ReactNode, useState } from "react";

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
  const [more, setMore] = useState(false);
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
        <Popover open={more} onOpenChange={setMore}>
          <PopoverTrigger className="cursor-pointer rounded-sm text-xs text-muted-foreground aria-expanded:text-foreground">
            More
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label={`More about: ${title}`}
            // A button in here starts something elsewhere, so this gets out of its way.
            onClick={(e) => (e.target as Element).closest("button") && setMore(false)}
            className="max-h-(--available-height) w-80 justify-items-start overflow-auto p-3 text-xs text-muted-foreground"
          >
            {children}
          </PopoverContent>
        </Popover>
      </div>
    </li>
  );
}
