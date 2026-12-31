// What a step does on a computer, acted out: a button pressed, text copied and pasted, keys held.
import type { ScreenAction } from "@openform/contracts";
import { Button } from "@openform/ui";
import { MousePointer as MousePointer2 } from "@openform/ui/icons";
import { cn } from "@openform/ui/lib/utils";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { visible } from "../../sessions/visible";
import { IdeMenu, IdePaste, IdeTool, inIde, TOOLS } from "./IdePicture";
import { after, RISE } from "./rise";

const forever = { duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" } as const;

/** `on` is whether it is this one's turn: only that one moves. */
function Keys({ keys, on }: { keys: readonly string[]; on: boolean }) {
  return (
    <span className="flex items-center justify-center gap-3">
      {keys.map((key, at) => (
        <motion.kbd
          // biome-ignore lint/suspicious/noArrayIndexKey: the keys of one press never move.
          key={at}
          className="min-w-16 rounded-lg border-b-4 bg-card px-4 py-3 text-center font-mono text-2xl"
          animate={on ? { y: [0, 0, 4, 4, 0], scale: [1, 1, 0.94, 0.94, 1] } : { y: 0, scale: 1 }}
          transition={on ? { ...forever, times: [0, 0.3 + at * 0.1, 0.45 + at * 0.05, 0.75, 1] } : { duration: 0 }}
        >
          {visible(key)}
        </motion.kbd>
      ))}
    </span>
  );
}

/** A thing to press. The one pointer glides to it on its turn, so that the order is seen. */
function Pressed({ children, on }: { children: string; on: boolean }) {
  const still = useReducedMotion();
  return (
    <span className="relative mx-auto inline-block">
      <motion.span
        className="pixel-pill inline-block rounded-full bg-primary px-8 py-3 text-2xl text-primary-foreground"
        animate={on && !still ? { scale: [1, 1, 0.9, 1, 1] } : { scale: 1 }}
        transition={on ? { ...forever, times: [0, 0.4, 0.5, 0.6, 1] } : { duration: 0 }}
      >
        {visible(children)}
      </motion.span>
      {(on || still) && (
        // Its tip on the button, not beside it.
        <motion.span aria-hidden="true" layoutId="pointer" className="absolute top-1/2 left-1/2 z-10">
          <MousePointer2 className="size-8 text-foreground fill-current" />
        </motion.span>
      )}
    </span>
  );
}

function Text({ text, kind, on }: { text: string; kind: "copy" | "type"; on: boolean }) {
  const still = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const lines = visible(text);
  return (
    <div className="grid min-h-0 gap-3">
      <div className="relative min-h-0 overflow-auto rounded-2xl bg-card p-4 text-left">
        {kind === "copy" && on && !still && (
          // The selection sweeping down the text.
          <motion.span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 bg-primary/25"
            animate={{ height: ["0%", "100%", "100%", "0%"] }}
            transition={{ ...forever, times: [0, 0.4, 0.95, 1] }}
          />
        )}
        <pre className="relative max-h-56 overflow-auto whitespace-pre-wrap font-mono text-sm wrap-anywhere">
          {kind === "type" && on && !still ? (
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
          <Keys keys={["Ctrl", "C"]} on={on && !still} />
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

function One({ action, on, code }: { action: ScreenAction; on: boolean; code: string | undefined }) {
  const still = useReducedMotion();
  switch (action.do) {
    case "click":
      return TOOLS.includes(action.on) ? <IdeTool tool={action.on} on={on} /> : <Pressed on={on}>{action.on}</Pressed>;
    case "press":
      return <Keys keys={action.keys} on={on && !still} />;
    case "copy":
      return <Text text={action.text} kind="copy" on={on} />;
    case "type":
      return <Text text={action.text} kind="type" on={on} />;
    case "paste":
      if (code !== undefined && /sketch|arduino/i.test(action.into)) {
        return (
          <div className="grid gap-3">
            <Keys keys={["Ctrl", "A"]} on={on && !still} />
            <Keys keys={["Ctrl", "V"]} on={on && !still} />
            <IdePaste code={code} on={on} />
          </div>
        );
      }
      return (
        <div className="grid gap-3">
          <Keys keys={["Ctrl", "V"]} on={on && !still} />
          <p className="rounded-2xl border-2 border-primary border-dashed p-6 text-lg">{visible(action.into)}</p>
        </div>
      );
  }
}

const SAYS = { click: "Press", press: "Keys", copy: "Copy", type: "Type", paste: "Paste into" } as const;

export function ScreenPicture({ actions }: { actions: readonly ScreenAction[] }) {
  const still = useReducedMotion();
  const [turn, setTurn] = useState(0);
  const id = useId();
  useEffect(() => {
    if (still || actions.length < 2) return;
    const next = setInterval(() => setTurn((t) => t + 1), forever.duration * 1000);
    return () => clearInterval(next);
  }, [still, actions.length]);
  const now = turn % actions.length;
  // A walk through the Arduino app's menus is drawn as that app.
  if (inIde(actions)) {
    return (
      <LayoutGroup id={id}>
        <IdeMenu path={actions.map((a) => (a.do === "click" ? a.on : ""))} now={now} />
      </LayoutGroup>
    );
  }
  return (
    <LayoutGroup id={id}>
      <ol
        aria-label="On the computer"
        className="flex size-full min-h-64 flex-wrap content-center-safe items-start justify-center-safe gap-10 overflow-auto rounded-2xl bg-muted/50 p-6 text-center"
      >
        {actions.map((action, at) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: the order is what tells them apart.
            key={at}
            style={after(at + 2)}
            className={cn(
              RISE,
              "grid max-h-full min-w-40 justify-items-stretch gap-3",
              (action.do === "copy" || action.do === "type" || action.do === "paste") && "flex-1 basis-96",
            )}
          >
            <span className="flex items-center justify-center gap-2 text-muted-foreground">
              {actions.length > 1 && (
                <span
                  className={cn(
                    "grid size-8 place-items-center rounded-full font-bold",
                    at === now && !still ? "bg-primary text-primary-foreground" : "bg-card text-foreground",
                  )}
                >
                  {at + 1}
                </span>
              )}
              {SAYS[action.do]}
            </span>
            <One action={action} on={at === now} code={actions.slice(0, at).findLast((a) => a.do === "copy")?.text} />
          </li>
        ))}
      </ol>
    </LayoutGroup>
  );
}
