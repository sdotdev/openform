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
  /** It can start an agent. */
  session: boolean;
}

const panelsFor = (has: Has) =>
  PANELS.filter(
    (p) => (has.agents || p.id !== "agents") && (has.run || p.id !== "run") && (has.session || p.id !== "session"),
  );

export function arrange(api: DockviewApi, has: Has) {
  api.clear();
  const add = (id: string, position?: { referencePanel: string; direction: Side }) => {
    const panel = PANELS.find((p) => p.id === id);
    if (panel) api.addPanel({ id, component: id, title: panel.title, ...(position ? { position } : {}) });
  };
  add("brief");
  add("tasks", { referencePanel: "brief", direction: "right" });
  add("parts", { referencePanel: "tasks", direction: "within" });
  add("materials", { referencePanel: "tasks", direction: "within" });
  add("requirements", { referencePanel: "brief", direction: "below" });
  if (has.agents) add("agents", { referencePanel: "tasks", direction: "within" });
  add("view3d", { referencePanel: "tasks", direction: "within" });
  if (has.run) add("run", { referencePanel: "requirements", direction: "within" });
  if (has.session) add("session", { referencePanel: "requirements", direction: "within" });
  api.getPanel("requirements")?.api.setActive();
  api.getPanel("tasks")?.api.setActive();
}

/** Puts the panels where they were, or in their first places. */
export function restore(api: DockviewApi, has: Has) {
  const saved = readLayout();
  if (saved) {
    try {
      api.fromJSON(saved);
      // A layout from an older openform may hold other panels.
      const wanted = panelsFor(has);
      if (wanted.every((p) => api.getPanel(p.id)) && api.panels.length === wanted.length) return;
    } catch {
      // Fall through to the first places.
    }
  }
  arrange(api, has);
}

export const remember = (api: DockviewApi) => api.onDidLayoutChange(() => writeLayout(api.toJSON()));

export function reset(api: DockviewApi) {
  const there = (id: string) => api.getPanel(id) !== undefined;
  const has = { agents: there("agents"), run: there("run"), session: there("session") };
  forgetLayout();
  arrange(api, has);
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
