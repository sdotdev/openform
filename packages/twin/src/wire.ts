// What the page and the worker say to each other.
import type { Input, InstanceId, Simulation } from "@openform/contracts";
import type { Fit, Fix, Fixes, Resized } from "./fixes.ts";
import type { Change } from "./proposed.ts";
import type { Frame, Setup } from "./twin.ts";

export type ToTwin =
  | { say: "ping" }
  | { say: "open"; setup: Setup }
  | { say: "run"; speed: number; until: "its_end" | "stopped" }
  | { say: "pause" }
  | { say: "step"; seconds: number }
  | { say: "speed"; speed: number }
  | { say: "give"; input: Input }
  | { say: "reset" }
  | { say: "save"; id: string; name: string; answer: number }
  /** Looks for changes that keep two pieces apart. `today` dates the figures that it works out, as "2026-12-27". */
  | { say: "fix"; pieces: [InstanceId, InstanceId]; today: string; answer: number }
  /** Looks at a part with another size against the same two pieces. With `in_a_run` it tries it in a whole run. */
  | { say: "size"; pieces: [InstanceId, InstanceId]; resized: Resized; in_a_run: boolean; answer: number }
  /** Tries a change that somebody else thought of, in a whole run. */
  | { say: "change"; pieces: [InstanceId, InstanceId]; change: Change; resized?: Resized; answer: number };

export interface Pace {
  running: boolean;
  /** Simulated seconds for each real one, as asked for. */
  asked: number;
  /** The same as it really is, over the last second. Absent until there is something to measure. */
  real?: number;
  /** Whether this computer cannot keep up. Say so on screen. */
  behind: boolean;
  /** Such as "Runs at 0.62 of real time, because this computer cannot run it faster." */
  text: string;
}

export type FromTwin =
  | { say: "ready" }
  | { say: "pong" }
  /** `same` names the colour screens that show what they showed in the last frame. Their pictures are left out here. */
  | { say: "frame"; frame: Frame; pace: Pace; same?: InstanceId[] }
  | { say: "saved"; simulation: Simulation; answer: number }
  /** What the search is doing now, in words. It comes between the runs that a search takes. */
  | { say: "trying"; text: string; answer: number }
  | { say: "fixes"; fixes: Fixes; answer: number }
  | { say: "fits"; fit: Fit; answer: number }
  | { say: "tried"; fix: Fix; answer: number }
  | { say: "failed"; message: string; answer?: number };
