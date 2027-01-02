// What a person does to a part of the run: pushes a stick, holds a button, turns a knob.
import type { Input, InstanceId, Project } from "@openform/contracts";
import type { Reading } from "@openform/twin";
import type { TwinStore } from "./store";

export type Control = "stick" | "button" | "key" | "slide" | "dial" | "endless";

const CONTROLS: Record<string, Control> = {
  joystick: "stick",
  "push-button": "button",
  "key-switch": "key",
  "slide-switch": "slide",
  "power-switch": "slide",
  dial: "dial",
  "rotary-encoder": "endless",
};

export function controlOf(project: Project, instance: string): Control | undefined {
  const piece = project.instances.find((i) => i.id === instance);
  return CONTROLS[project.parts.find((p) => p.id === piece?.part_id)?.twin_model ?? ""];
}

/** What a press on this piece works: the push button that it is fixed to, such as under a cap, or itself. */
export function workedBy(project: Project, instance: string): string {
  const joint = project.joints.find((j) => j.child === instance && j.moves.motion === "fixed");
  const kind = joint && controlOf(project, joint.parent);
  return joint && (kind === "button" || kind === "key") ? joint.parent : instance;
}

const unit = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 20) / 20;

/** Pixels of the mouse that push a stick to its end, and that turn a knob from end to end. */
const STICK_PX = 50;
const KNOB_PX = 150;

export function press(store: TwinStore, id: InstanceId, down: boolean) {
  store.act({ input: down ? "press" : "let_go", instance_id: id });
}

export const push = (store: TwinStore, id: InstanceId, share: number, axis?: "x" | "y") =>
  store.act({ input: "dial", instance_id: id, share, ...(axis && { axis }) } as Input);

/** Does it when so much of the run has passed, which on a slow computer takes longer than on the clock. */
export function after(store: TwinStore, seconds: number, then: () => void) {
  const now = () => store.getState().frame?.seconds;
  const from = now() ?? 0;
  const stop = store.onFrame(() => {
    const at = now();
    // A run that was reset is another one.
    if (at !== undefined && at >= from && at < from + seconds) return;
    stop();
    if (at !== undefined && at >= from) then();
  });
}

const flicks = new Map<string, number>();

/** A stick pushed and let go again. A newer push of it is not cut short by the one before. */
export function flick(store: TwinStore, id: InstanceId, axis: "x" | "y", to: number) {
  const key = `${id} ${axis}`;
  const mine = (flicks.get(key) ?? 0) + 1;
  flicks.set(key, mine);
  push(store, id, to, axis);
  // Long enough for a joint to move a visible step.
  after(store, 0.4, () => {
    if (flicks.get(key) === mine) push(store, id, 0.5, axis);
  });
}

/** A press that is over at once, held long enough for a program to see it. */
export function tap(store: TwinStore, id: InstanceId) {
  press(store, id, true);
  after(store, 0.25, () => press(store, id, false));
}

const holds = new Map<string, number>();

/**
 * The mouse takes hold of a part. `axes` are the part's own x and y as they lie on the screen.
 * `move` gets how far the mouse is from where it took hold.
 */
export function grab(
  store: TwinStore,
  kind: Control,
  id: InstanceId,
  reading: Reading | undefined,
  axes: { x: [number, number]; y: [number, number] },
) {
  let moved = false;
  const sent: [number, number] = [0.5, 0.5];
  const from = reading?.kind === "dial" ? reading.share : reading?.kind === "endless_knob" ? reading.turns : 0.5;
  let turned = from;
  const seconds = () => store.getState().frame?.seconds ?? 0;
  const down = seconds();
  const mine = (holds.get(id) ?? 0) + 1;
  holds.set(id, mine);
  if (kind === "button" || kind === "key") press(store, id, true);
  if (kind === "slide")
    press(store, id, !((reading?.kind === "switch" || reading?.kind === "power") && reading.closed));
  return {
    move(dx: number, dy: number) {
      moved ||= Math.hypot(dx, dy) > 4;
      if (!moved) return;
      if (kind === "stick") {
        for (const [n, axis] of (["x", "y"] as const).entries()) {
          const [ax, ay] = axes[axis];
          const share = unit(0.5 + (dx * ax + dy * ay) / (2 * STICK_PX));
          if (share !== sent[n]) push(store, id, share, axis);
          sent[n] = share;
        }
      } else if (kind === "dial" || kind === "endless") {
        const share = unit(from + dx / KNOB_PX);
        if (share !== turned) push(store, id, share);
        turned = share;
      }
    },
    /** `cancelled` when the system took the pointer away: nothing was clicked. */
    end(cancelled = false) {
      if (kind === "button" || kind === "key") {
        // A click after a run has ended opens it again, which takes longer than the click. No run
        // time has passed then, so the press and the let go would reach the program together.
        if (seconds() > down) press(store, id, false);
        else
          after(store, 0.25, () => {
            // Held again since: that press has its own let go.
            if (holds.get(id) === mine) press(store, id, false);
          });
      }
      if (kind !== "stick") return;
      // Its spring takes a stick back to the middle. One that was only clicked is pressed down.
      if (moved) push(store, id, 0.5);
      else if (!cancelled) tap(store, id);
    },
  };
}
