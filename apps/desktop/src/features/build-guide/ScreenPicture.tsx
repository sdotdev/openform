// What a step does on a computer, acted out: a button pressed, text copied and pasted, keys held.
import type { ScreenAction } from "@openform/contracts";
import { Button } from "@openform/ui";
import { cn } from "@openform/ui/lib/utils";
import { MousePointer2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { visible } from "../../sessions/visible";
import { after, RISE } from "./rise";

const forever = { duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" } as const;

function Keys({ keys }: { keys: readonly string[] }) {
  const still = useReducedMotion();
  return (
    <span className="flex items-center justify-center gap-3">
      {keys.map((key, at) => (
        <motion.kbd
          // biome-ignore lint/suspicious/noArrayIndexKey: the keys of one press never move.
          key={at}
          className="min-w-16 rounded-lg border-b-4 bg-card px-4 py-3 text-center font-mono text-2xl"
          animate={still ? {} : { y: [0, 0, 4, 4, 0], scale: [1, 1, 0.94, 0.94, 1] }}
          transition={{ ...forever, times: [0, 0.3 + at * 0.1, 0.45 + at * 0.05, 0.75, 1] }}
        >
          {visible(key)}
        </motion.kbd>
      ))}
    </span>
  );
}

/** A thing that a pointer comes to and presses. */
function Pressed({ children }: { children: string }) {
  const still = useReducedMotion();
  return (
    <span className="relative mx-auto inline-block">
      <motion.span
        className="pixel-pill inline-block rounded-full bg-primary px-8 py-3 text-2xl text-primary-foreground"
        animate={still ? {} : { scale: [1, 1, 0.92, 1, 1] }}
        transition={{ ...forever, times: [0, 0.5, 0.58, 0.66, 1] }}
      >
        {visible(children)}
      </motion.span>
      <motion.span
        aria-hidden="true"
        className="absolute top-2/3 left-2/3"
        animate={still ? {} : { x: [90, 0, 0, 90], y: [70, 0, 0, 70] }}
        transition={{ ...forever, times: [0, 0.45, 0.8, 1] }}
      >
        <MousePointer2 className="size-8 fill-foreground text-background" />
      </motion.span>
    </span>
  );
}

function Text({ text, kind }: { text: string; kind: "copy" | "type" }) {
  const still = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const lines = visible(text);
  return (
    <div className="grid min-h-0 gap-3">
      <div className="relative min-h-0 overflow-auto rounded-2xl bg-card p-4 text-left">
        {kind === "copy" && !still && (
          // The selection sweeping down the text.
          <motion.span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 bg-primary/25"
            animate={{ height: ["0%", "100%", "100%", "0%"] }}
            transition={{ ...forever, times: [0, 0.4, 0.95, 1] }}
          />
        )}
        <pre className="relative max-h-56 overflow-auto whitespace-pre-wrap font-mono text-sm wrap-anywhere">
          {kind === "type" && !still ? (
            <motion.span
              className="inline-block"
              animate={{ clipPath: ["inset(0 100% 0 0)", "inset(0 0% 0 0)", "inset(0 0% 0 0)"] }}
              transition={{ ...forever, times: [0, 0.6, 1] }}
            >
              {lines}
            </motion.span>
          ) : (
            lines
          )}
        </pre>
      </div>
      {kind === "copy" && (
        <>
          <Keys keys={["Ctrl", "C"]} />
          <Button
            variant="secondary"
            className="justify-self-center"
            // As it is written, not as it is shown.
            onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </>
      )}
    </div>
  );
}

function One({ action }: { action: ScreenAction }) {
  switch (action.do) {
    case "click":
      return <Pressed>{action.on}</Pressed>;
    case "press":
      return <Keys keys={action.keys} />;
    case "copy":
      return <Text text={action.text} kind="copy" />;
    case "type":
      return <Text text={action.text} kind="type" />;
    case "paste":
      return (
        <div className="grid gap-3">
          <Keys keys={["Ctrl", "V"]} />
          <p className="rounded-2xl border-2 border-primary border-dashed p-6 text-lg">{visible(action.into)}</p>
        </div>
      );
  }
}

const SAYS = { click: "Press", press: "Keys", copy: "Copy", type: "Type", paste: "Paste into" } as const;

export function ScreenPicture({ actions }: { actions: readonly ScreenAction[] }) {
  return (
    <ol
      aria-label="On the computer"
      className="flex size-full min-h-64 flex-wrap content-center-safe items-start justify-center-safe gap-8 overflow-auto rounded-2xl bg-muted/50 p-6 text-center"
    >
      {actions.map((action, at) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: the order is what tells them apart.
          key={at}
          style={after(at + 2)}
          className={cn(
            RISE,
            "grid max-h-full min-w-40 justify-items-stretch gap-2",
            (action.do === "copy" || action.do === "type") && "flex-1 basis-96",
          )}
        >
          <span className="text-muted-foreground">
            {actions.length > 1 && `${at + 1} · `}
            {SAYS[action.do]}
          </span>
          <One action={action} />
        </li>
      ))}
    </ol>
  );
}
