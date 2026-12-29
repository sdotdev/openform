// The agent's cursor: it goes where the agent works, and to what the agent asks
// to show, so that the user sees what is being done and by whom.
import "@openform/crew/crew.css";
import { AgentCharacter } from "@openform/crew";
import { MousePointer2Icon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { type RefObject, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useProject } from "../../context";
import { SessionsContext } from "../../sessions/context";
import type { SessionsState } from "../../sessions/store";
import { type Activity, activityOf } from "./activity";
import { ROOM, type Spot, useMark } from "./mark";
import { type Shown, viewOf } from "./shown";
import { groupOf, type Views } from "./views";

const STEP_MS = 550;
const STAYS_MS = 2_500;
/** How often what it points at is looked for again: a view may be drawn late, or move. */
const LOOK_MS = 250;

/** Where the cursor goes, one after the other, by the `data-show` of what is there. */
export function stopsOf(shown: ReturnType<Shown["state"]>["asked"]) {
  if (!shown) return [];
  const { show } = shown;
  const view = viewOf(show);
  if (!view) return [];
  const last = show.wire
    ? "drawing"
    : show.material
      ? `material-${show.material}`
      : show.run
        ? "run"
        : view === "view3d"
          ? "model"
          : undefined;
  return [`tab-${groupOf(view).id}`, ...(last ? [last] : [])];
}

const nothing = () => () => {};
const none = (): SessionsState | undefined => undefined;

/** What the chat's agent is doing, when it is doing something. */
export function useActivity(): Activity | undefined {
  const store = useContext(SessionsContext);
  const state = useSyncExternalStore(store?.subscribe ?? nothing, store?.getState ?? none);
  const { opened } = useProject();
  if (!store || !state) return undefined;
  return activityOf(state, store.current(), opened.folder, (turn, block, saved, last) =>
    store.shown(turn, "reply", block, saved, last),
  );
}

/** From this long on, the cursor says how long a step has taken, so that waiting is told from stopping. */
const SHOWS_TIME_S = 5;

/** Whole seconds since this step began. */
function useSeconds(step: string | undefined) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (step === undefined) return;
    const begun = Date.now();
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - begun) / 1000)), 1000);
    return () => clearInterval(tick);
  }, [step]);
  return seconds;
}

const took = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** Places in a view it moves between while it has nothing smaller to point at. */
const ROAMS = [
  [0.35, 0.3],
  [0.6, 0.45],
  [0.45, 0.65],
  [0.25, 0.5],
] as const;
const ROAM_MS = 1_500;

/** Below every row of tabs: the cursor on a tab reads as "press here", which nothing asks. */
function underTabs(side: HTMLElement, spot: Spot): Spot {
  const rows = [...side.querySelectorAll('[role="tablist"]')].map((row) => row.getBoundingClientRect().bottom);
  const floor = Math.max(0, ...rows) + 12;
  return spot.y < floor ? { x: spot.x, y: floor } : spot;
}

/** The middle of the first of these that is on screen. */
function spotOf(side: HTMLElement, names: (string | undefined)[]): Spot | undefined {
  for (const name of names) {
    if (!name) continue;
    const found = side.querySelector(`[data-show="${CSS.escape(name)}"]`);
    const box = found?.getBoundingClientRect();
    // Kept far enough from the edges for its words to be read.
    if (box?.width)
      return {
        x: Math.min(box.left + box.width / 2, innerWidth - ROOM.x),
        y: Math.min(box.top + Math.min(box.height / 2, 160), innerHeight - ROOM.y),
      };
  }
  return undefined;
}

/** Over the chat's box, beside its line that says the agent works. Its steps are told there. */
function spotInChat(): Spot | undefined {
  const box = document.querySelector("#panel-session textarea")?.getBoundingClientRect();
  return box?.width ? { x: box.left + box.width * 0.55, y: box.top - ROOM.y } : undefined;
}

export function AgentCursor({ views, side }: { views: Views; side: RefObject<HTMLElement | null> }) {
  const { shown } = views;
  const { asked, left } = useSyncExternalStore(shown.subscribe, shown.state);
  const view = useSyncExternalStore(views.subscribe, views.current);
  const work = useActivity();
  /** Where the agent's asking to show something has taken it, while it does. */
  const [showing, setShowing] = useState<string>();
  const [at, setAt] = useState<Spot>();
  const seconds = useSeconds(work?.key);
  const still = useReducedMotion() ?? false;
  // A request of the agent's to show something goes first.
  const marked = useMark(side, shown, showing || work?.view !== view ? undefined : work, still);

  useEffect(() => {
    const stops = stopsOf(asked);
    const timers = stops.map((stop, i) => setTimeout(() => setShowing(stop), i * STEP_MS + 30));
    if (stops.length) timers.push(setTimeout(() => setShowing(undefined), stops.length * STEP_MS + STAYS_MS));
    return () => {
      for (const timer of timers) clearTimeout(timer);
      setShowing(undefined);
    };
  }, [asked]);

  // Opens what the agent works on, once for each step, and again when the user asks to follow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the whole step.
  useEffect(() => {
    // A project behind the one on screen is left as it is.
    if (work?.open && work.view && side.current?.checkVisibility())
      shown.follow(work.view, work.view === "files" ? work.file : undefined);
  }, [work?.key, left, shown]);

  const part = work?.view === view ? work?.part : undefined;
  const busy = work !== undefined;
  // Work in a view that is not the one on screen is pointed at by that view's tab.
  const elsewhere = busy && work.view !== undefined && work.view !== view ? work.view : undefined;
  // What has no place in any view is seen in the chat. Between steps it stays where it was.
  const inChat = busy && work.view === undefined && work.words !== "Thinking";
  /** Nothing is being done to anything in view: it waits, and is seen to. */
  const waiting = busy && !showing && (inChat || elsewhere !== undefined || work.words === "Thinking");
  useEffect(() => {
    if (!showing && !busy) return setAt(undefined);
    const look = () => {
      const all = side.current;
      if (!all) return;
      // Never on the tabs: what a tab stands for is pointed at inside its view.
      const stop = showing?.startsWith("tab-") ? undefined : showing;
      const tab = elsewhere && `tab-${groupOf(elsewhere).id}`;
      let to = showing ? spotOf(all, [stop, "view"]) : inChat ? spotInChat() : spotOf(all, [tab, part, "view"]);
      const page =
        !showing &&
        !inChat &&
        !elsewhere &&
        !still &&
        work?.words !== "Thinking" &&
        all.querySelector('[data-show="view"]');
      const box = page ? page.getBoundingClientRect() : undefined;
      if (box?.width) {
        const [x, y] = ROAMS[Math.floor(Date.now() / ROAM_MS) % ROAMS.length] as (typeof ROAMS)[number];
        to = {
          x: Math.min(box.left + box.width * x, innerWidth - ROOM.x),
          y: Math.min(box.top + box.height * y, innerHeight - ROOM.y),
        };
      }
      setAt((before) => {
        const next = to ?? before ?? spotInChat();
        return before && next && before.x === next.x && before.y === next.y ? before : next;
      });
    };
    const first = setTimeout(look, 30);
    const again = setInterval(look, LOOK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [showing, busy, inChat, elsewhere, part, side, still, work?.words]);

  const spot = marked?.cursor ?? at;
  if (!spot) return null;
  const to = side.current && !inChat ? underTabs(side.current, spot) : spot;
  const words = showing ? undefined : work?.words;
  // A step that is over, or that waits for the user, takes no longer.
  const timed = words !== undefined && /ing\b/.test(words) && work?.key !== "asks" && seconds >= SHOWS_TIME_S;
  return (
    <>
      {marked && (
        <div
          // Drawn anew for each thing, so that the eye sees it take hold.
          key={marked.of}
          aria-hidden
          data-testid="agent-mark"
          className="agent-mark pointer-events-none fixed z-40"
          style={marked.box}
        />
      )}
      <motion.div
        aria-hidden
        data-testid="agent-cursor"
        className="pointer-events-none fixed top-0 left-0 z-50 text-primary"
        // It arrives where it first appears, and travels from then on.
        initial={{ x: to.x, y: to.y }}
        animate={{ x: to.x, y: to.y }}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 170, damping: 24, mass: 0.8 }}
      >
        <div className={waiting ? "agent-waits" : !marked && words ? "agent-busy" : undefined}>
          <MousePointer2Icon className="size-5 fill-current drop-shadow" />
          <span className="absolute top-3 left-3 flex items-center gap-1">
            <AgentCharacter discipline={work?.agent ?? "lead"} status="working" size={28} />
            {words && (
              <span className="max-w-56 truncate rounded-full bg-primary px-2 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground shadow">
                {words}
                {timed && ` · ${took(seconds)}`}
                {waiting && (
                  <span className="agent-dots">
                    <i>.</i>
                    <i>.</i>
                    <i>.</i>
                  </span>
                )}
              </span>
            )}
          </span>
        </div>
      </motion.div>
    </>
  );
}
