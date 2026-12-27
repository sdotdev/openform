// Everything the app does to the panels, so that the keyboard can do all of it.
import type { DockviewApi } from "dockview-react";
import { forgetLayout, readLayout, writeLayout } from "./layout";
import { PANELS } from "./panels";

export type Side = "left" | "right" | "above" | "below" | "within";

/** What the core can do, which decides the panels that there are. */
export interface Has {
  /** It keeps events. */
  agents: boolean;
  /** It can supply firmware. */
  run: boolean;
}

/** The views of the product, as tabs, in the order of the work. */
const ORDER = ["view3d", "brief", "requirements", "parts", "materials", "run", "tasks", "agents"];

const has = new WeakMap<DockviewApi, Has>();

const panelsOf = ({ agents, run }: Has) => ORDER.filter((id) => (agents || id !== "agents") && (run || id !== "run"));

/** Whether a panel can be shown at all. The chat is beside the panels, and always there. */
export const offers = (api: DockviewApi, id: string) =>
  id === "session" || panelsOf(has.get(api) ?? { agents: false, run: false }).includes(id);

export function arrange(api: DockviewApi) {
  api.clear();
  let first: string | undefined;
  // A project starts with words, so those are shown until there is something to see.
  for (const id of panelsOf(has.get(api) ?? { agents: false, run: false })) {
    const panel = PANELS.find((p) => p.id === id);
    if (!panel) continue;
    const position = first ? { position: { referencePanel: first, direction: "within" as const } } : {};
    api.addPanel({ id, component: id, title: panel.title, ...position });
    first ??= id;
  }
  api.getPanel("brief")?.api.setActive();
}

/** Puts the panels where they were, or in their first places. */
export function restore(api: DockviewApi, core: Has) {
  has.set(api, core);
  const saved = readLayout();
  if (saved) {
    try {
      api.fromJSON(saved);
      // A layout from an older openform may hold other panels.
      const wanted = panelsOf(core);
      if (wanted.every((id) => api.getPanel(id)) && api.panels.length === wanted.length) return;
    } catch {
      // Fall through to the first places.
    }
  }
  arrange(api);
}

export const remember = (api: DockviewApi) => api.onDidLayoutChange(() => writeLayout(api.toJSON()));

/** Puts the panels back in their first places. */
export function reset(api: DockviewApi) {
  forgetLayout();
  arrange(api);
}

export function show(api: DockviewApi, id: string) {
  api.getPanel(id)?.api.setActive();
  focusWhenDrawn(`panel-${id}`);
}

/** A panel that was hidden is drawn a frame or two later. */
export function focusWhenDrawn(element: string, frames = 30) {
  requestAnimationFrame(() => {
    const found = document.getElementById(element);
    if (found) found.focus();
    else if (frames > 0) focusWhenDrawn(element, frames - 1);
  });
}

/** Moves the panel in use next to, or in with, the group beside it. */
export function move(api: DockviewApi, side: Side) {
  const panel = api.activePanel;
  if (!panel) return;
  const other = api.groups.find((group) => group !== panel.group);
  const group = side === "within" ? other : panel.group.panels.length > 1 ? panel.group : other;
  if (group) panel.api.moveTo({ group, position: side === "within" ? "center" : sideToPosition[side] });
  show(api, panel.id);
}

const sideToPosition = { left: "left", right: "right", above: "top", below: "bottom" } as const;

const STEP_PX = 80;

/** The dividers can be dragged; this is the same for the keyboard. */
export function resize(api: DockviewApi, change: "wider" | "narrower" | "taller" | "shorter") {
  const group = api.activePanel?.group;
  if (!group) return;
  const by = change === "wider" || change === "taller" ? STEP_PX : -STEP_PX;
  group.api.setSize(
    change === "wider" || change === "narrower" ? { width: group.width + by } : { height: group.height + by },
  );
}
