import { BRIEFING } from "./briefing";

/** Nothing goes to an agent out of the user's sight. */
export function Told() {
  return (
    <details className="ml-auto max-w-[85%] text-xs text-muted-foreground">
      <summary className="cursor-pointer text-right">openform also told the agent how to help</summary>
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
