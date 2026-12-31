// The agent's cursor: it goes where the agent works, and to what the agent asks
// to show, so that the user sees what is being done and by whom.
import "@openform/crew/crew.css";
import { AgentCharacter } from "@openform/crew";
import { MousePointer as MousePointer2Icon } from "@openform/ui/icons";
import { motion, useReducedMotion } from "motion/react";
import { type RefObject, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useProject } from "../../context";
import { SessionsContext } from "../../sessions/context";
import type { SessionsState } from "../../sessions/store";
import { type Activity, AGENTS, activityOf, whereAgents } from "./activity";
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

/** The agents at work in the chat's running request: where each one is. */
export function useCrewAt() {
  const store = useContext(SessionsContext);
  useSyncExternalStore(store?.subscribe ?? nothing, store?.getState ?? none);
  const { opened } = useProject();
  const turn = store?.current()?.turns.at(-1);
  return turn && !turn.ended ? whereAgents(turn.items, opened.folder) : undefined;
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

  // Work in a view that is not the one on screen is pointed at by that view's tab.
  const elsewhere = work?.view !== undefined && work.view !== view ? work.view : undefined;
  useEffect(() => {
    if (!showing && !elsewhere) return setAt(undefined);
    const look = () => {
      // Shown things are never pointed at on the tabs: what a tab stands for is inside its view.
      const stop = showing?.startsWith("tab-") ? undefined : showing;
      const names = elsewhere && !showing ? [`tab-${groupOf(elsewhere).id}`] : [stop, "view"];
      const to = side.current && spotOf(side.current, names);
      // Just under a tab, so that its name is still read.
      const next = to && elsewhere && !showing ? { x: to.x, y: to.y + 14 } : to;
      setAt((before) => (before && next && before.x === next.x && before.y === next.y ? before : (next ?? before)));
    };
    const first = setTimeout(look, 30);
    const again = setInterval(look, LOOK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [showing, elsewhere, side]);

  // Only where there is something to point at. Thinking, replying and work that has
  // no place in any view are told in the chat: a cursor over empty room says nothing.
  const to = marked?.cursor ?? at;
  if (!to) return null;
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
        // Once the user has taken over, the agent's own cursor is what takes them back.
        aria-hidden={!left}
        data-testid="agent-cursor"
        className="pointer-events-none fixed top-0 left-0 z-50 text-primary"
        // It arrives where it first appears, and travels from then on.
        initial={{ x: to.x, y: to.y }}
        animate={{ x: to.x, y: to.y }}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 170, damping: 24, mass: 0.8 }}
      >
        <button
          type="button"
          tabIndex={left ? 0 : -1}
          aria-label={`Follow the ${AGENTS[work?.agent ?? "lead"]}`}
          title="Follow"
          onClick={shown.followAgain}
          className={left ? "pointer-events-auto cursor-pointer" : ""}
        >
          <MousePointer2Icon className="size-5 fill-current drop-shadow" />
          <span className="absolute top-3 left-3 flex items-center gap-1">
            <AgentCharacter discipline={work?.agent ?? "lead"} status="working" size={28} />
            {words && (
              <span className="max-w-56 truncate rounded-full bg-primary px-2 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground shadow">
                {words}
                {timed && ` · ${took(seconds)}`}
              </span>
            )}
          </span>
        </button>
      </motion.div>
    </>
  );
}
