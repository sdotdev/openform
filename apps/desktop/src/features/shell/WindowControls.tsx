// Minimize, maximize and close, where the system draws no title bar.
import { Button } from "@openform/ui";
import { Copy as CopyIcon, Minus as MinusIcon, Square as SquareIcon, X as XIcon } from "@openform/ui/icons";
import { useEffect, useState } from "react";
import { frame } from "./window-link";

// As tall as the bar and against its edge, so that a flick to the corner closes.
const BUTTON = "h-12 w-11 rounded-none text-muted-foreground hover:text-foreground";

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!frame.buttons) return;
    const look = () => void frame.isMaximized().then(setMaximized);
    look();
    addEventListener("resize", look);
    return () => removeEventListener("resize", look);
  }, []);
  if (!frame.buttons) return null;
  return (
    <fieldset aria-label="Window" className="flex shrink-0">
      <Button variant="ghost" className={BUTTON} aria-label="Minimize" onClick={frame.minimize}>
        <MinusIcon aria-hidden />
      </Button>
      <Button
        variant="ghost"
        className={BUTTON}
        aria-label={maximized ? "Restore" : "Maximize"}
        onClick={frame.toggleMaximize}
      >
        {maximized ? (
          <CopyIcon aria-hidden className="-scale-x-100 size-3.5" />
        ) : (
          <SquareIcon aria-hidden className="size-3.5" />
        )}
      </Button>
      <Button
        variant="ghost"
        className={`${BUTTON} hover:bg-destructive! hover:text-white!`}
        aria-label="Close"
        onClick={frame.close}
      >
        <XIcon aria-hidden />
      </Button>
    </fieldset>
  );
}
