// What the chat's agent asked to bring on screen. It only changes what is in
// view. The panels take their part of a request when they are there for it,
// because a view may be drawn only after it is opened.
import type { Show } from "@openform/contracts";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { type ViewId, ViewsContext } from "./views";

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
  guide: "guide",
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

/** A request that waits for the user's yes is dropped after this long. */
const HELD_MS = 60_000;
/** Right after the agent changed the view, a press there was aimed at the old one. */
const GUARD_MS = 700;
/** How many requests close together are kept. */
const KEPT = 5;

/** The same ranges as the core's, checked again before anything moves. */
export function inRange({
  turn_degrees: turn = 0,
  tip_degrees: tip = 0,
  zoom = 0,
  explode = 0,
  cut,
  joints = {},
}: Show) {
  const within = (n: number, most: number) => Math.abs(n) <= most;
  const share = (n: number) => n >= 0 && n <= 100;
  return (
    within(turn, 360) &&
    within(tip, 90) &&
    within(zoom, 10) &&
    share(explode) &&
    share(cut?.at ?? 0) &&
    Object.values(joints).every((n) => within(n ?? 0, 360))
  );
}

export interface Asked {
  number: number;
  show: Show;
  at: number;
  /** The user pressed "Show me" for it. */
  confirmed: boolean;
}

export interface ShownState {
  /** The newest of what is being shown. */
  asked: Asked | undefined;
  /** What waits for the user's yes. */
  held: readonly Show[];
  /** The user took over while the agent worked, so its work is no longer followed. */
  left: boolean;
  /** The file that the agent works on, to be opened where files are shown. */
  file: { path: string; number: number } | undefined;
}

export class Shown {
  #state: ShownState = { asked: undefined, held: [], left: false, file: undefined };
  /** What the panels may still take, oldest first. */
  #open: Asked[] = [];
  #number = 0;
  #busyUntil = Number.NEGATIVE_INFINITY;
  #switched = Number.NEGATIVE_INFINITY;
  #touches = 0;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  readonly #taken = new Set<string>();
  readonly #listeners = new Set<() => void>();
  /** Whether something on screen says that the user is at work: a dialog, a field, a held button. */
  atWork: () => boolean = () => false;

  /** `go` says whether the view changed. */
  constructor(readonly views: { go: (view: ViewId, byAgent: true) => boolean }) {}

  subscribe = (changed: () => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };
  state = () => this.#state;

  /** The pointer moved over the views. Nothing new moves for a while. */
  moved = () => {
    this.#busyUntil = Date.now() + BUSY_MS;
  };

  /** The user pressed, typed, scrolled or went elsewhere. That ends what was being shown. */
  touched = () => {
    this.moved();
    this.#touches += 1;
    this.#open = [];
    if (!this.#state.left) this.#set({ ...this.#state, left: true });
  };

  /** Whether what is on screen may be moved for the agent right now. */
  free = () => !this.#state.left && Date.now() >= this.#busyUntil && !this.atWork();

  /**
   * Opens what the agent works on, unless the user is busy or has taken over.
   * Says whether that view is now the one on screen.
   */
  follow = (view: ViewId, file?: string) => {
    if (!this.free()) return false;
    if (this.views.go(view, true)) this.#switched = Date.now();
    // Also when the same file is written again, so that it is read again.
    if (file) this.#set({ ...this.#state, file: { path: file, number: ++this.#number } });
    return true;
  };

  /** The user's wish to be taken along again. */
  followAgain = () => {
    this.#busyUntil = Number.NEGATIVE_INFINITY;
    this.#set({ ...this.#state, left: false, file: undefined });
  };

  /** The user asked for a file of their own, so the agent's last one is not opened over it. */
  dropFile = () => this.#set({ ...this.#state, file: undefined });

  /** Says from now on whether the user has taken over, for what moves over several frames. */
  interrupted = () => {
    const before = this.#touches;
    return () => this.#touches !== before;
  };

  /**
   * Whether this press was meant for the view that the agent just took away. It
   * is asked once for each press, and never says so twice for one change.
   */
  takePress = () => {
    const meant = Date.now() - this.#switched < GUARD_MS;
    this.#switched = Number.NEGATIVE_INFINITY;
    return meant;
  };

  ask = (show: Show) => {
    if (!inRange(show)) return;
    if (Date.now() < this.#busyUntil || this.atWork()) this.hold(show);
    else this.#begin(show, false);
  };

  /** Keeps a request for the user's yes. */
  hold = (show: Show) => {
    clearTimeout(this.#expiry);
    this.#expiry = setTimeout(this.forget, HELD_MS);
    this.#set({ ...this.#state, held: [...this.#state.held, show].slice(-KEPT) });
  };

  /** Drops what waits: it belonged to another chat or an earlier request. */
  forget = () => {
    clearTimeout(this.#expiry);
    if (this.#state.held.length) this.#set({ ...this.#state, held: [] });
  };

  /** Another chat or a new request: nothing of the one before may still act. */
  end = () => {
    this.#open = [];
    this.#touches += 1;
    this.forget();
    this.#set({ ...this.#state, left: false, file: undefined });
  };

  /** The user's yes to what waits. */
  showHeld = () => {
    const { held } = this.#state;
    this.forget();
    for (const show of held) this.#begin(show, true);
  };

  #begin(show: Show, confirmed: boolean) {
    const view = viewOf(show);
    if (view) {
      // A press by the user's own hand needs no guard, nor does a view that stays.
      if (this.views.go(view, true) && !confirmed) this.#switched = Date.now();
    }
    const asked = { number: ++this.#number, show, at: Date.now(), confirmed };
    this.#open = [...this.#open, asked].slice(-KEPT);
    this.#set({ ...this.#state, asked });
  }

  /** Gives each taker once what is for its view, oldest first. */
  take(taker: string, view: ViewId): Asked[] {
    return this.#open.filter((asked) => {
      const key = `${taker}/${asked.number}`;
      if (viewOf(asked.show) !== view || this.#taken.has(key) || Date.now() - asked.at > OLD_MS) return false;
      this.#taken.add(key);
      return true;
    });
  }

  #set(state: ShownState) {
    this.#state = state;
    for (const changed of this.#listeners) changed();
  }
}

const nothing = () => () => {};
const none = () => undefined;

/** Hands each request for a view to its panel once, as soon as the panel is `ready` for it. */
export function useShown(
  view: ViewId,
  ready: boolean,
  apply: (show: Show, confirmed: boolean) => void,
  /** Its own name, where two takers of one view need different things to be ready. */
  taker: string = view,
) {
  const shown = useContext(ViewsContext)?.shown;
  const asked = useSyncExternalStore(shown?.subscribe ?? nothing, shown ? () => shown.state().asked : none);
  const does = useRef(apply);
  does.current = apply;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` says that there is something to take.
  useEffect(() => {
    if (!ready) return;
    for (const { show, confirmed } of shown?.take(taker, view) ?? []) does.current(show, confirmed);
  }, [shown, asked, ready, view, taker]);
  return shown;
}
