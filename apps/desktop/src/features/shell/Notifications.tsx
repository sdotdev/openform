// What openform has to tell, behind one button in the title bar, not as bars over
// the project. Each part of the app sends its lines here with <Notify>.

import { Button } from "@openform/ui";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@openform/ui/components/popover";
import { Bell } from "@openform/ui/icons";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

/** One element for all lines. It is kept while the popover is closed, and moved into it. */
function makeBox() {
  const box = document.createElement("div");
  // The lines are bars elsewhere. In here they are rows.
  box.className = "peer flex flex-col gap-1 [&_.border-b]:rounded-md [&_.border-b]:border-0";
  return box;
}

const NoticeBox = createContext<HTMLElement | null>(null);

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [box] = useState(makeBox);
  return <NoticeBox value={box}>{children}</NoticeBox>;
}

/** Puts its children in the notifications. Each line carries `data-notice`, and
    `data-notice="warn"` when it needs the person. Without a provider it stays where it is. */
export function Notify({ children }: { children: ReactNode }) {
  const box = useContext(NoticeBox);
  return box ? createPortal(children, box) : children;
}

export function Notifications() {
  const box = useContext(NoticeBox);
  const [open, setOpen] = useState(false);
  const watch = useCallback(
    (changed: () => void) => {
      const seen = new MutationObserver(changed);
      if (box) seen.observe(box, { childList: true, subtree: true, attributeFilter: ["data-notice"] });
      return () => seen.disconnect();
    },
    [box],
  );
  const counted = useSyncExternalStore(watch, () =>
    box
      ? `${box.querySelectorAll("[data-notice]").length} ${box.querySelectorAll('[data-notice="warn"]').length}`
      : "0 0",
  );
  const [count = 0, warns = 0] = counted.split(" ").map(Number);
  // A press that leads somewhere else closes the list. A native listener, as the lines
  // belong to other parts of the React tree.
  useEffect(() => {
    const leave = (e: Event) => {
      if ((e.target as Element).closest("[data-leaves]")) setOpen(false);
    };
    box?.addEventListener("click", leave);
    return () => box?.removeEventListener("click", leave);
  }, [box]);
  const hold = useCallback((place: HTMLDivElement | null) => void (box && place?.prepend(box)), [box]);
  const said = count === 1 ? "1 notification" : `${count} notifications`;
  return (
    <>
      <p role="status" className="sr-only">
        {count > 0 && said}
      </p>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button variant="ghost" size="icon-sm" className="relative" aria-label="Notifications">
              <Bell aria-hidden className="size-5" />
              {count > 0 && (
                <span
                  className={`-top-0.5 -right-0.5 absolute min-w-4 rounded-full px-1 text-center font-medium text-[0.625rem] leading-4 ${warns > 0 ? "bg-status-warn text-background" : "bg-primary text-primary-foreground"}`}
                >
                  {count > 9 ? "9+" : count}
                </span>
              )}
            </Button>
          }
        />
        <PopoverContent
          sideOffset={12}
          align="end"
          className="max-h-[min(32rem,70dvh)] w-96 max-w-[calc(100vw-1rem)] overflow-auto"
        >
          <PopoverTitle>Notifications</PopoverTitle>
          <div ref={hold}>
            <p className="hidden text-muted-foreground peer-[:not(:has([data-notice]))]:block">Nothing to report.</p>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
