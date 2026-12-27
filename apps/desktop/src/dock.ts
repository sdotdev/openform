// Everything the app does to the panels, so that the keyboard can do all of it.
import type { DockviewApi } from "dockview-react";
import { forgetLayout, readLayout, readStage, writeLayout, writeStage } from "./layout";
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

/**
 * The work in order. Each stage shows only what it needs, so that there is
 * never a row of eight tabs to choose from.
 */
export const STAGES = [
  { id: "plan", title: "Plan", says: "Say what the product is and what it must do." },
  { id: "build", title: "Build", says: "See what it is made of, and how big and heavy it is." },
  { id: "test", title: "Test", says: "Run it in simulation and watch it move." },
  { id: "agents", title: "Agents", says: "Ask an agent, and see what agents are doing." },
] as const;

export type Stage = (typeof STAGES)[number]["id"];

/** The panels of each stage: those on the left, and those to the right of them. */
const LAYOUT: Record<Stage, { left: string[]; right: string[]; share: number }> = {
  plan: { left: ["brief"], right: ["requirements"], share: 0.55 },
  build: { left: ["parts", "materials"], right: ["view3d"], share: 0.38 },
  test: { left: ["run"], right: ["view3d"], share: 0.38 },
  agents: { left: ["session", "tasks"], right: ["agents"], share: 0.5 },
};

const exists = (id: string, has: Has) =>
  (has.agents || id !== "agents") && (has.run || id !== "run") && (has.session || id !== "session");

const panelsOf = (stage: Stage, has: Has) =>
  [...LAYOUT[stage].left, ...LAYOUT[stage].right].filter((id) => exists(id, has));

/** A stage with nothing to do in it is not offered. Test needs a way to run. */
export const stagesFor = (has: Has) =>
  STAGES.filter((s) => (s.id === "test" ? has.run : panelsOf(s.id, has).length > 0));

interface Staged {
  has: Has;
  stage: Stage;
  listeners: Set<() => void>;
}

const staged = new WeakMap<DockviewApi, Staged>();

export const stageOf = (api: DockviewApi): Stage => staged.get(api)?.stage ?? "plan";
export const hasOf = (api: DockviewApi): Has => staged.get(api)?.has ?? { agents: false, run: false, session: false };

export function onStage(api: DockviewApi, listener: () => void) {
  staged.get(api)?.listeners.add(listener);
  return () => void staged.get(api)?.listeners.delete(listener);
}

/** Whether a panel can be shown at all, whichever stage is on screen. */
export const offers = (api: DockviewApi, id: string) =>
  stagesFor(hasOf(api)).some((s) => panelsOf(s.id, hasOf(api)).includes(id));

export function arrange(api: DockviewApi, has: Has, stage: Stage) {
  api.clear();
  const { left, right, share } = LAYOUT[stage];
  const add = (ids: string[], beside?: string) => {
    let first: string | undefined;
    for (const id of ids) {
      const panel = PANELS.find((p) => p.id === id);
      if (!panel || !exists(id, has)) continue;
      const position = first
        ? { referencePanel: first, direction: "within" as const }
        : beside
          ? { referencePanel: beside, direction: "right" as const }
          : undefined;
      api.addPanel({ id, component: id, title: panel.title, ...(position ? { position } : {}) });
      first ??= id;
    }
    if (first) api.getPanel(first)?.api.setActive();
    return first;
  };
  const beside = add(left);
  add(right, beside);
  if (beside && api.groups.length > 1) api.getPanel(beside)?.group.api.setSize({ width: api.width * share });
}

/** Puts a stage's panels where they were, or in their first places. */
function lay(api: DockviewApi, has: Has, stage: Stage) {
  const saved = readLayout(stage);
  if (saved) {
    try {
      api.fromJSON(saved);
      // A layout from an older openform may hold other panels.
      const wanted = panelsOf(stage, has);
      if (wanted.every((id) => api.getPanel(id)) && api.panels.length === wanted.length) return;
    } catch {
      // Fall through to the first places.
    }
  }
  arrange(api, has, stage);
}

export function restore(api: DockviewApi, has: Has) {
  const saved = readStage();
  const stage = stagesFor(has).find((s) => s.id === saved)?.id ?? "plan";
  staged.set(api, { has, stage, listeners: new Set() });
  lay(api, has, stage);
}

export function setStage(api: DockviewApi, stage: Stage) {
  const now = staged.get(api);
  if (!now || now.stage === stage) return;
  now.stage = stage;
  writeStage(stage);
  lay(api, now.has, stage);
  for (const listener of now.listeners) listener();
}

export const remember = (api: DockviewApi) => api.onDidLayoutChange(() => writeLayout(stageOf(api), api.toJSON()));

/** Puts every stage's panels back, and shows the one on screen in its first places. */
export function reset(api: DockviewApi) {
  forgetLayout();
  arrange(api, hasOf(api), stageOf(api));
}

/** As on a first start: every layout forgotten, and the first stage shown. */
export function startAgain(api: DockviewApi) {
  const now = staged.get(api);
  if (!now) return;
  forgetLayout();
  now.stage = "plan";
  arrange(api, now.has, "plan");
  for (const listener of now.listeners) listener();
}

export function show(api: DockviewApi, id: string) {
  if (!api.getPanel(id)) {
    const stage = stagesFor(hasOf(api)).find((s) => panelsOf(s.id, hasOf(api)).includes(id));
    if (stage) setStage(api, stage.id);
  }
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
