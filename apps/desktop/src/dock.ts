// Everything the app does to the panels, so that the keyboard can do all of it.
import type { DockviewApi } from "dockview-react";
import { forgetLayout, readLayout, writeLayout } from "./layout";
import { PANELS } from "./panels";

export type Side = "left" | "right" | "above" | "below" | "within";

/** The panels this project can show. The agents need a core that keeps events. */
const panelsFor = (agents: boolean) => PANELS.filter((p) => agents || p.id !== "agents");

export function arrange(api: DockviewApi, agents: boolean) {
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
  if (agents) add("agents", { referencePanel: "tasks", direction: "within" });
  api.getPanel("tasks")?.api.setActive();
}

/** Puts the panels where they were, or in their first places. */
export function restore(api: DockviewApi, agents: boolean) {
  const saved = readLayout();
  if (saved) {
    try {
      api.fromJSON(saved);
      // A layout from an older openform may hold other panels.
      const wanted = panelsFor(agents);
      if (wanted.every((p) => api.getPanel(p.id)) && api.panels.length === wanted.length) return;
    } catch {
      // Fall through to the first places.
    }
  }
  arrange(api, agents);
}

export const remember = (api: DockviewApi) => api.onDidLayoutChange(() => writeLayout(api.toJSON()));

export function reset(api: DockviewApi) {
  const agents = api.getPanel("agents") !== undefined;
  forgetLayout();
  arrange(api, agents);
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
