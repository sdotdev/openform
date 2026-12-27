// Everything the app does to the panels, so that the keyboard can do all of it.
import type { DockviewApi } from "dockview-react";
import { forgetLayout, readLayout, writeLayout } from "./layout";
import { PANELS } from "./panels";

export type Side = "left" | "right" | "above" | "below" | "within";

export function arrange(api: DockviewApi) {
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
  api.getPanel("tasks")?.api.setActive();
}

/** Puts the panels where they were, or in their first places. */
export function restore(api: DockviewApi) {
  const saved = readLayout();
  if (saved) {
    try {
      api.fromJSON(saved);
      // A layout from an older openform may hold other panels.
      if (PANELS.every((p) => api.getPanel(p.id)) && api.panels.length === PANELS.length) return;
    } catch {
      // Fall through to the first places.
    }
  }
  arrange(api);
}

export const remember = (api: DockviewApi) => api.onDidLayoutChange(() => writeLayout(api.toJSON()));

export function reset(api: DockviewApi) {
  forgetLayout();
  arrange(api);
}

export function show(api: DockviewApi, id: string) {
  api.getPanel(id)?.api.setActive();
  // The panel is drawn after this turn.
  requestAnimationFrame(() => document.getElementById(`panel-${id}`)?.focus());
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
