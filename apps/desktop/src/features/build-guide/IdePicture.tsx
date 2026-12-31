// The Arduino app, drawn as it is laid out, so that the user knows where to press. Only what the
// step names is written in a menu: the other rows are blank, as nobody has said what stands there.
import type { ScreenAction } from "@openform/contracts";
import { ArrowRight, Check, ChevronRight, MousePointer as MousePointer2 } from "@openform/ui/icons";
import { cn } from "@openform/ui/lib/utils";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { visible } from "../../sessions/visible";

const MENUS = ["File", "Edit", "Sketch", "Tools", "Help"];
/** The round buttons at the far left of the app's top bar. */
export const TOOLS = ["Verify", "Upload"];

export const inIde = (actions: readonly ScreenAction[]) =>
  actions[0]?.do === "click" && MENUS.includes(actions[0].on) && actions.every((a) => a.do === "click");

/** What a new sketch holds. */
const NEW_SKETCH = `void setup() {
  // put your setup code here, to run once:
}

void loop() {
  // put your main code here, to run repeatedly:
}`;

/** The one pointer, gliding to whatever is pressed now. */
function Pointer() {
  return (
    <motion.span aria-hidden="true" layoutId="pointer" className="absolute top-1/2 left-1/2 z-20">
      <MousePointer2 className="size-7 text-foreground fill-current" />
    </motion.span>
  );
}

function Window({
  menu,
  tool,
  children,
}: {
  /** What stands under one of the menu names. */
  menu?: { name: string; open: ReactNode; pressed: boolean } | undefined;
  tool?: { name: string; on: boolean } | undefined;
  children?: ReactNode;
}) {
  return (
    <div className="w-full overflow-hidden rounded-lg border bg-card text-left">
      <div className="flex gap-1 px-2 py-1 text-sm">
        {MENUS.map((name) => (
          <span
            key={name}
            className={cn("relative rounded px-2", menu?.name === name && "bg-primary text-primary-foreground")}
          >
            {name}
            {menu?.name === name && menu.pressed && <Pointer />}
            {menu?.name === name && menu.open}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2 px-3 py-2" style={{ background: "var(--real-teal)" }}>
        {TOOLS.map((name) => {
          const Icon = name === "Verify" ? Check : ArrowRight;
          return (
            <motion.span
              key={name}
              className="relative grid size-9 place-items-center rounded-full"
              style={{ background: "var(--real-white)", color: "var(--real-black)" }}
              animate={tool?.name === name && tool.on ? { scale: [1, 1, 0.85, 1] } : { scale: 1 }}
              transition={{ duration: 2.4, repeat: Number.POSITIVE_INFINITY, times: [0, 0.4, 0.5, 0.6] }}
            >
              <Icon aria-hidden className="size-5" />
              {tool?.name === name && <Pointer />}
            </motion.span>
          );
        })}
        {/* Where the board is chosen. */}
        <span className="h-7 w-40 rounded" style={{ background: "var(--real-white)", opacity: 0.35 }} />
      </div>
      {children}
    </div>
  );
}

/** A menu open, with the named row lit and its own menu beside it. */
function Menu({ path, now, level }: { path: readonly string[]; now: number; level: number }) {
  const lit = now >= level;
  return (
    <span
      className={cn(
        "absolute z-10 grid w-44 gap-2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg",
        level === 1 ? "top-full left-0 mt-1" : "top-0 left-full ml-2",
      )}
    >
      <span className="mx-2 h-2 w-24 rounded-full bg-foreground/15" />
      <span className="mx-2 h-2 w-16 rounded-full bg-foreground/15" />
      <span
        className={cn(
          "relative flex items-center justify-between gap-1 rounded px-2 py-1 text-sm",
          lit ? "bg-primary text-primary-foreground" : "bg-muted",
        )}
      >
        {visible(path[level] ?? "")}
        {level < path.length - 1 && <ChevronRight aria-hidden className="size-4 shrink-0" />}
        {now === level && <Pointer />}
        {level < path.length - 1 && now > level && <Menu path={path} now={now} level={level + 1} />}
      </span>
      <span className="mx-2 h-2 w-20 rounded-full bg-foreground/15" />
    </span>
  );
}

/** A path through the menus, one press after another. */
export function IdeMenu({ path, now }: { path: readonly string[]; now: number }) {
  const still = useReducedMotion();
  // Without movement, all of the path stands open.
  const at = still ? path.length - 1 : now;
  return (
    <div
      role="img"
      aria-label={`In the Arduino app, press ${path.map(visible).join(", then ")}.`}
      className="grid size-full min-h-80 content-center justify-items-center overflow-auto rounded-2xl bg-muted/50 p-6"
    >
      <div aria-hidden="true" className="w-full max-w-4xl">
        <Window
          menu={{
            name: path[0] ?? "",
            pressed: at === 0,
            open: path.length > 1 && at > 0 ? <Menu path={path} now={at} level={1} /> : null,
          }}
        >
          <div className="h-72" />
        </Window>
      </div>
    </div>
  );
}

export function IdeTool({ tool, on }: { tool: string; on: boolean }) {
  const still = useReducedMotion();
  return (
    <div role="img" aria-label={`In the Arduino app, press ${tool}.`} className="w-[32rem] max-w-full">
      <Window tool={{ name: tool, on: on && !still }}>
        <div className="h-32" />
      </Window>
    </div>
  );
}

/** The new sketch is picked whole, and the program takes its place. */
export function IdePaste({ code, on }: { code: string; on: boolean }) {
  const still = useReducedMotion();
  const loop = { duration: 2.4, repeat: Number.POSITIVE_INFINITY, times: [0, 0.2, 0.55, 0.6, 1] };
  const moving = on && !still;
  return (
    <div role="img" aria-label="In the Arduino app, select everything, then paste over it.">
      <Window>
        <div className="relative h-44 overflow-hidden font-mono text-xs">
          {!still && (
            <motion.pre
              className="absolute inset-0 p-3 whitespace-pre-wrap"
              animate={moving ? { opacity: [1, 1, 1, 0, 0] } : { opacity: 1 }}
              transition={loop}
            >
              {/* Picked, as select all shows it. */}
              <motion.span
                className="absolute inset-0 bg-primary/40"
                initial={{ opacity: 0 }}
                animate={{ opacity: moving ? [0, 1, 1, 0, 0] : 0 }}
                transition={loop}
              />
              {NEW_SKETCH}
            </motion.pre>
          )}
          <motion.pre
            className="absolute inset-0 p-3 whitespace-pre-wrap wrap-anywhere"
            initial={{ opacity: still ? 1 : 0 }}
            animate={moving ? { opacity: [0, 0, 0, 1, 1] } : { opacity: still ? 1 : 0 }}
            transition={loop}
          >
            {visible(code)}
          </motion.pre>
        </div>
      </Window>
    </div>
  );
}
