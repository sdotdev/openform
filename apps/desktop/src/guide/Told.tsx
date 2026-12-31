import { Info } from "@openform/ui/icons";
import { BRIEFING } from "./briefing";

/** Nothing goes to an agent out of the user's sight. */
export function Told() {
  return (
    <details className="ml-auto max-w-[85%] text-muted-foreground text-xs">
      <summary
        aria-label="openform also told the agent how to help"
        title="openform also told the agent how to help"
        className="ml-auto flex w-fit cursor-pointer list-none rounded-full p-1 hover:text-foreground"
      >
        <Info aria-hidden className="size-3.5" />
      </summary>
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        tabIndex={0}
        className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono whitespace-pre-wrap"
      >
        {BRIEFING}
      </pre>
    </details>
  );
}
