import { type RefObject, useEffect, useRef } from "react";
import type { AgentStatus } from "./crew";
import { useReducedMotion } from "./motion";

/**
 * The small movements of a character: a blink, a look around, a hop. Each plays
 * once and ends. Between two of them nothing runs but one timer, so a crew at
 * rest costs next to nothing.
 *
 * A movement shows a mood, and the mood is the status that the events gave.
 * Only an agent at work reads and nods, and it does so often. One at rest moves
 * now and then, in ways that cannot be taken for work.
 */
export const acts = {
  blink: 130,
  "blink-twice": 520,
  "look-left": 1600,
  "look-right": 1600,
  "look-up": 1400,
  tilt: 1000,
  stretch: 900,
  hop: 700,
  doze: 2600,
  sigh: 2200,
  read: 1500,
  nod: 650,
  perk: 600,
  call: 900,
  cheer: 1200,
  shake: 700,
  droop: 1600,
} as const;
export type Act = keyof typeof acts;

interface Mood {
  /** Seconds between two movements, at least and at most. */
  every: [number, number];
  /** One of these each time. A name that is there twice comes twice as often. */
  does: readonly Act[];
  /** Played once, when the status becomes this while the character is on screen. */
  turns?: Act;
}

const rest: Mood = {
  every: [4, 11],
  does: ["blink", "blink", "blink", "blink-twice", "look-left", "look-right", "look-up", "tilt", "stretch", "hop"],
};

export const moods: Record<AgentStatus, Mood> = {
  ready: rest,
  queued: { every: [5, 9], does: ["doze"] },
  working: { every: [0.6, 2], does: ["read", "read", "read", "nod", "blink"], turns: "perk" },
  waiting: { every: [3, 6], does: ["call", "blink", "blink-twice"], turns: "call" },
  blocked: { every: [5, 10], does: ["sigh", "blink", "look-up"], turns: "sigh" },
  review: { every: [4, 9], does: ["blink", "look-left", "look-right", "tilt"] },
  returned: { every: [4, 9], does: ["blink", "look-up", "tilt"], turns: "tilt" },
  interrupted: { every: [5, 10], does: ["sigh", "blink"], turns: "shake" },
  done: { every: [6, 14], does: ["blink", "blink-twice", "hop", "tilt"], turns: "cheer" },
  failed: { every: [7, 14], does: ["droop"], turns: "shake" },
  between: rest,
};

/**
 * A move of the whole body is drawn for every frame that it lasts. Resting
 * characters take turns at those, so that a big crew costs no more than a small
 * one. A blink or a look is drawn twice, and needs no turn.
 */
let free = 0;
const APART = 8000;
const cheap: readonly Act[] = ["blink", "blink-twice", "look-left", "look-right", "look-up"];

/** A view that has just opened is still for this long, so that it shows how things are. */
const OPENING = 1.5;

/** Puts `data-act` on the element while a movement plays. React does not draw again for it. */
export function useLife(element: RefObject<Element | null>, status: AgentStatus) {
  const still = useReducedMotion();
  // What it was when it last moved. Opening a view shows how things are, and reacts to nothing.
  const was = useRef(status);

  useEffect(() => {
    const changed = was.current !== status;
    was.current = status;
    const node = element.current;
    const mood = moods[status];
    if (still || !node || !mood) return;
    let timer: ReturnType<typeof setTimeout>;
    const rests = (first = 0) => {
      const [least, most] = mood.every;
      timer = setTimeout(() => play(), (first + least + Math.random() * (most - least)) * 1000);
    };
    const play = (act = mood.does[Math.floor(Math.random() * mood.does.length)] as Act) => {
      // Nobody sees a hidden page, so it rests until the next turn.
      if (document.hidden) return rests();
      if (status !== "working" && act !== mood.turns && !cheap.includes(act)) {
        // Its turn has not come, so it only blinks.
        if (Date.now() < free) return play("blink");
        free = Date.now() + APART;
      }
      node.setAttribute("data-act", act);
      timer = setTimeout(() => {
        node.removeAttribute("data-act");
        rests();
      }, acts[act]);
    };
    if (changed && mood.turns) play(mood.turns);
    else rests(OPENING);
    return () => {
      clearTimeout(timer);
      node.removeAttribute("data-act");
    };
  }, [element, status, still]);
}
