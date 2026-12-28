// What the chat's agent asked to bring on screen. It only changes what is in
// view. The panels take their part of a request when they are there for it,
// because a view may be drawn only after it is opened.
import type { Show } from "@openform/contracts";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { type ViewId, type Views, ViewsContext } from "./views";

/** While the user was busy on this side this short time ago, nothing is moved under them. */
const BUSY_MS = 5_000;
/** A request that no panel could take in this time is dropped. */
const OLD_MS = 15_000;

const VIEW: Record<NonNullable<Show["view"]>, ViewId> = {
  brief: "brief",
  model: "view3d",
  materials: "materials",
  circuit: "wiring",
  files: "files",
  parts: "parts",
  buy: "buy",
  team: "agents",
};

/** The view that a request is about. */
export function viewOf(show: Show): ViewId | undefined {
  if (show.wire) return "wiring";
  if (show.material) return "materials";
  const { view, ...rest } = show;
  if (Object.values(rest).some((value) => value !== undefined)) return "view3d";
  return view && VIEW[view];
}

export interface Asked {
  number: number;
  show: Show;
  at: number;
}

export interface ShownState {
  /** What is being shown now. */
  asked: Asked | undefined;
  /** What waits, because the user was busy. */
  held: Show | undefined;
}

export class Shown {
  #state: ShownState = { asked: undefined, held: undefined };
  #number = 0;
  #touched = Number.NEGATIVE_INFINITY;
  readonly #taken = new Set<string>();
  readonly #listeners = new Set<() => void>();

  constructor(readonly views: Pick<Views, "go">) {}

  subscribe = (changed: () => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };
  state = () => this.#state;

  /** The user pressed, typed or scrolled on the side of the views. */
  touched = () => {
    this.#touched = Date.now();
  };

  ask = (show: Show) => {
    if (Date.now() - this.#touched < BUSY_MS) this.#set({ ...this.#state, held: show });
    else this.now(show);
  };

  now = (show: Show) => {
    this.#taken.clear();
    const view = viewOf(show);
    if (view) this.views.go(view);
    this.#set({ asked: { number: ++this.#number, show, at: Date.now() }, held: undefined });
  };

  /** Gives each taker the request once. */
  take(taker: string): Show | undefined {
    const { asked } = this.#state;
    if (!asked || this.#taken.has(taker) || Date.now() - asked.at > OLD_MS) return undefined;
    this.#taken.add(taker);
    return asked.show;
  }

  #set(state: ShownState) {
    this.#state = state;
    for (const changed of this.#listeners) changed();
  }
}

const nothing = () => () => {};
const none = () => undefined;

/** Hands a request to a panel once, as soon as the panel is `ready` for it. */
export function useShown(taker: string, ready: boolean, apply: (show: Show) => void) {
  const shown = useContext(ViewsContext)?.shown;
  const asked = useSyncExternalStore(shown?.subscribe ?? nothing, shown ? () => shown.state().asked : none);
  const does = useRef(apply);
  does.current = apply;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` says that there is something to take.
  useEffect(() => {
    const show = ready ? shown?.take(taker) : undefined;
    if (show) does.current(show);
  }, [shown, asked, ready, taker]);
}
