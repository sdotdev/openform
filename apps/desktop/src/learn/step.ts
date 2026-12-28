// The step that the user does themselves: keep two pieces apart. openform only
// says whether it worked, and never writes anything here.
import { useSyncExternalStore } from "react";
import { made, type TwinState, type TwinStore } from "../twin/store";
import { check, type Goal, type Verdict } from "./check";

interface Step {
  goal: Goal;
  /** What the project was when the two were seen to touch. */
  from: string;
  /** What was seen then, in words. */
  saw: string;
}

interface Holder {
  step: Step | undefined;
  listeners: Set<() => void>;
}

const all = new WeakMap<object, Holder>();

export function useYourself(twin: TwinStore) {
  let found = all.get(twin);
  if (!found) {
    found = { step: undefined, listeners: new Set() };
    all.set(twin, found);
  }
  const it = found;
  const step = useSyncExternalStore(
    (listener) => {
      it.listeners.add(listener);
      return () => void it.listeners.delete(listener);
    },
    () => it.step,
  );
  const set = (next: Step | undefined) => {
    it.step = next;
    for (const listener of it.listeners) listener();
  };
  return [step, set] as const;
}

/** The answer for the run on screen, and whether anything was changed since the step began. */
export function answer({ goal, from }: Step, ended: TwinState["ended"]): Verdict {
  // The run that showed the two touch does not count against the user.
  return check(goal, ended && made(ended.project) !== from ? ended : undefined);
}
