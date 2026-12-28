// The open project, in the header: its name, and closing it.
import { Button, Status } from "@openform/ui";
import { XIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

export function ProjectTab({
  name,
  folder,
  readOnly,
  busy,
  titleRef,
  onClose,
  children,
}: {
  name: string;
  folder: string;
  readOnly: boolean;
  busy: string | undefined;
  titleRef: Ref<HTMLHeadingElement>;
  onClose: () => void;
  /** What else can be done with the open project. */
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex min-w-0 items-center gap-1 rounded-pill border bg-card py-0.5 pr-0.5 pl-3">
        <h1 ref={titleRef} tabIndex={-1} className="max-w-48 truncate font-medium text-sm" title={folder}>
          {name}
        </h1>
        <Button variant="ghost" size="icon-xs" aria-label="Close project" title="Close project" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </div>
      {children}
      {readOnly && <Status tone="locked">Read only</Status>}
      <p role="status" className="truncate text-muted-foreground">
        {busy}
      </p>
    </>
  );
}
