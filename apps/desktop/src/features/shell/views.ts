// Which view of the product is on screen, and everything the app does to the
// views, so that the keyboard can do all of it.
import type { Project } from "@openform/contracts";
import { createContext } from "react";
import { keep, read, TAB } from "../../own";
import { Shown } from "./shown";

/** A view has its own section, `panel-<id>`. */
export type ViewId =
  "brief" | "view3d" | "materials" | "wiring" | "files" | "parts" | "buy" | "guide" | "brand" | "tests" | "agents";

/** The tabs over the views, and the views under each. A project starts with words. */
export const GROUPS = [
  { id: "brief", title: "Brief", views: ["brief"] },
  { id: "model", title: "3D model", views: ["view3d", "materials"] },
  { id: "circuit", title: "Circuit", views: ["wiring"] },
  { id: "code", title: "Code and files", views: ["files"] },
  { id: "build", title: "Build", views: ["guide", "parts", "buy"] },
  { id: "brand", title: "Brand", views: ["brand"] },
  { id: "tests", title: "Tests", views: ["tests"] },
  { id: "team", title: "Team", views: ["agents"] },
] as const satisfies readonly { id: string; title: string; views: readonly ViewId[] }[];

const HARDWARE: readonly ViewId[] = ["view3d", "materials", "wiring", "parts", "buy", "guide"];
/** A project of software alone shows no CAD or hardware. One that has parts shows it whatever it says. */
export const shows = (project: Project | undefined, view: ViewId) =>
  !project?.manifest.software || project.parts.length > 0 || !HARDWARE.includes(view);

export const groupOf = (view: ViewId) => GROUPS.find((g) => (g.views as readonly ViewId[]).includes(view)) ?? GROUPS[0];

export class Views {
  #current: ViewId = GROUPS.flatMap((g) => g.views as readonly ViewId[]).find((v) => v === read(TAB)) ?? "brief";
  readonly #listeners = new Set<() => void>();
  readonly #shown = new Set<() => void>();

  /** Told when something asks to see a view, whether or not it is the current one. */
  onShow = (asked: () => void) => {
    this.#shown.add(asked);
    return () => void this.#shown.delete(asked);
  };
  /** What the chat's agent asked to bring on screen. */
  readonly shown: Shown = new Shown(this);

  subscribe = (changed: () => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };
  current = () => this.#current;

  /** The view fills the window, and the chat is put away until it is wanted. */
  #full = false;
  full = () => this.#full;
  fill = (full: boolean) => {
    if (full === this.#full) return;
    this.#full = full;
    for (const changed of this.#listeners) changed();
  };
  /** Brings the chat back, and moves the keyboard to it or to a part of it. */
  chat = (part = "panel-session") => {
    this.fill(false);
    focusWhenDrawn(part);
  };

  go = (view: ViewId, byAgent = false) => {
    if (view === this.#current) return false;
    // The user went elsewhere, by a tab, a key or the command menu.
    if (!byAgent) this.shown.touched();
    this.#current = view;
    // Only the user's own choice is kept, so that a new project does not open where an agent went.
    if (!byAgent) keep(TAB, view);
    for (const changed of this.#listeners) changed();
    return true;
  };

  /** Brings a view to the front, and moves the keyboard to it or to a part of it. */
  show = (view: ViewId, part = `panel-${view}`) => {
    for (const asked of this.#shown) asked();
    this.go(view);
    focusWhenDrawn(part);
  };

  /** Opens a folded tool inside a view, and moves the keyboard to it. */
  unfold = (view: ViewId, heading: string, frames = 120) => {
    for (const asked of this.#shown) asked();
    this.go(view);
    requestAnimationFrame(() => {
      // The view's content may still be loading.
      const fold = document.getElementById(heading)?.closest("details");
      if (fold) {
        fold.open = true;
        fold.querySelector("summary")?.focus();
      } else if (frames > 0) this.unfold(view, heading, frames - 1);
    });
  };
}

/** A view that was hidden is drawn a frame or two later. */
export function focusWhenDrawn(element: string, frames = 30) {
  requestAnimationFrame(() => {
    const found = document.getElementById(element);
    if (found) found.focus();
    else if (frames > 0) focusWhenDrawn(element, frames - 1);
  });
}

export const ViewsContext = createContext<Views | undefined>(undefined);
