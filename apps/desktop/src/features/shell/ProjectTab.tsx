// One open project, in the header: its name, and closing it. A press on one that is
// not on screen shows it.
import { Button, Status } from "@openform/ui";
import { XIcon } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useState } from "react";

const PILL = "flex shrink-0 items-center gap-1 rounded-pill border py-0.5 pr-0.5";

export function ProjectTab({
  name,
  folder,
  readOnly,
  busy,
  shown,
  asks,
  titleRef,
  onShow,
  onClose,
  children,
}: {
  name: string;
  folder: string;
  readOnly: boolean;
  busy: string | undefined;
  /** Whether this project is the one on screen. */
  shown: boolean;
  /** Whether an agent in it waits for an answer. */
  asks: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  onShow: () => void;
  onClose: () => void;
  /** What else can be done with the open project. */
  children?: ReactNode;
}) {
  // Most readings are over in a blink, and each write reads again. Only one that takes a while says so.
  const [late, setLate] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setLate(busy), 700);
    return () => clearTimeout(timer);
  }, [busy]);
  if (!shown)
    return (
      <li className={`${PILL} border-transparent`}>
        <Button variant="ghost" size="xs" title={folder} onClick={onShow}>
          <span className="max-w-32 truncate">{name}</span>
        </Button>
        <span aria-live="polite" className="shrink-0 empty:hidden">
          {asks && <Status tone="warn">Needs you</Status>}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label={`Close ${name}`} title="Close project" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </li>
    );
  return (
    <li className="flex shrink-0 items-center gap-1.5">
      <div className={`${PILL} bg-card pl-3`}>
        <h1 ref={titleRef} tabIndex={-1} className="max-w-48 truncate font-medium text-sm" title={folder}>
          {name}
        </h1>
        <Button variant="ghost" size="icon-xs" aria-label="Close project" title="Close project" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </div>
      {children}
      {readOnly && <Status tone="locked">Read only</Status>}
      <p role="status" className="max-w-48 truncate text-muted-foreground">
        {busy === late ? busy : undefined}
      </p>
    </li>
  );
}
