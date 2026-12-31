import type { Input, InstanceId, Simulation } from "@openform/contracts";
import type { Fit, Fix, Fixes, Resized } from "./fixes.ts";
import type { Change } from "./proposed.ts";
import type { Frame, Setup } from "./twin.ts";
import type { FromTwin, Pace, ToTwin } from "./wire.ts";

/** Written as a method, so that a real worker fits, whose own type for this takes a whole event. */
type Hears<Event> = { hears(event: Event): void }["hears"];

/** The part of a `Worker` that this uses. */
export interface WorkerLike {
  postMessage(message: ToTwin): void;
  onmessage: Hears<{ data: FromTwin }> | null;
  onerror: Hears<{ message?: string }> | null;
  terminate(): void;
}

/** The part of a page's `document` that this uses. */
export interface PageLike {
  readonly hidden: boolean;
  addEventListener(event: "visibilitychange", listener: () => void): void;
  removeEventListener(event: "visibilitychange", listener: () => void): void;
}

export interface Listener {
  /** At most 60 times a second while it runs, and once after each change while it does not. */
  frame(frame: Frame, pace: Pace): void;
  /** In plain words, ready to show. */
  failed(message: string): void;
}

type Answer = Simulation | Fixes | Fit | Fix;

interface Waits {
  done(answer: Answer): void;
  failed(error: Error): void;
  trying?: ((text: string) => void) | undefined;
}

/** How often the page asks a worker that runs a part's own code whether it is still there. */
export const PING_MS = 5_000;
/** How many of those may go by in silence: while it runs, and while it looks for a fix, which takes long. */
const MOST_SILENT = 6;
const MOST_SILENT_SEARCH = 24;
const STOPPED =
  "The simulation stopped answering, so it was stopped. A part whose behaviour was written by AI can do this. Run it again, or remove that part's code.";

/** A twin in a web worker, seen from the page. */
export class TwinClient {
  readonly #worker: WorkerLike;
  readonly #answers = new Map<number, Waits>();
  readonly #page: PageLike | undefined;
  /** What the screens showed last. The worker sends a picture only when it changed. */
  #shown: Frame["readings"] = {};
  #count = 0;
  /**
   * Watches a design with code of its own, which the sandbox cannot always
   * interrupt. Ticks are counted, not time, because a hidden page ticks slowly.
   */
  #watch: ReturnType<typeof setInterval> | undefined;
  #silent = 0;
  readonly #listener: Listener;
  /** What runs, or goes on as soon as the page can be seen again. */
  #running: { speed: number; until: "its_end" | "stopped" } | undefined;

  /** `new TwinClient(new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }), listener)` */
  constructor(worker: WorkerLike, listener: Listener, page: PageLike | undefined = globalThis.document) {
    this.#worker = worker;
    this.#page = page;
    this.#listener = listener;
    page?.addEventListener("visibilitychange", this.#seen);
    worker.onmessage = ({ data }) => {
      this.#silent = 0;
      if (data.say === "frame") listener.frame(this.#whole(data.frame, data.same), data.pace);
      else if (data.say === "trying") this.#answers.get(data.answer)?.trying?.(data.text);
      else if (data.say === "saved") this.#answered(data.answer, data.simulation);
      else if (data.say === "fixes") this.#answered(data.answer, data.fixes);
      else if (data.say === "fits") this.#answered(data.answer, data.fit);
      else if (data.say === "tried") this.#answered(data.answer, data.fix);
      else if (data.say === "failed") {
        const waits = data.answer === undefined ? undefined : this.#answers.get(data.answer);
        if (data.answer !== undefined) this.#answers.delete(data.answer);
        if (waits) waits.failed(new Error(data.message));
        else listener.failed(data.message);
      }
    };
    worker.onerror = ({ message }) => {
      const text = `The simulation stopped by itself${message ? `: ${message}` : ""}. Open it again.`;
      for (const waits of this.#answers.values()) waits.failed(new Error(text));
      this.#answers.clear();
      listener.failed(text);
    };
  }

  #tick() {
    if (++this.#silent <= (this.#answers.size > 0 ? MOST_SILENT_SEARCH : MOST_SILENT)) {
      this.#worker.postMessage({ say: "ping" });
      return;
    }
    for (const waits of this.#answers.values()) waits.failed(new Error(STOPPED));
    this.#answers.clear();
    this.#running = undefined;
    this.close();
    this.#listener.failed(STOPPED);
  }

  /** The reading itself is used again, so that the page can see that there is nothing to draw. */
  #whole(frame: Frame, same: InstanceId[] = []): Frame {
    for (const id of same) {
      const before = this.#shown[id];
      if (before) frame.readings[id] = before;
    }
    this.#shown = frame.readings;
    return frame;
  }

  #answered(answer: number, value: Answer) {
    this.#answers.get(answer)?.done(value);
    this.#answers.delete(answer);
  }

  /** Nobody watches a hidden page, so the run waits and leaves the computer alone. */
  readonly #seen = () => {
    if (!this.#running) return;
    if (this.#page?.hidden) this.#worker.postMessage({ say: "pause" });
    else this.#worker.postMessage({ say: "run", ...this.#running });
  };

  open(setup: Setup) {
    this.#running = undefined;
    clearInterval(this.#watch);
    this.#silent = 0;
    this.#watch = setup.project.parts.some((part) => part.behaviour)
      ? setInterval(() => this.#tick(), PING_MS)
      : undefined;
    this.#worker.postMessage({ say: "open", setup });
  }

  /** `speed` is simulated seconds for each real one. A saved run stops at its end. Live, it goes on until it is stopped. */
  run(speed = 1, until: "its_end" | "stopped" = "its_end") {
    this.#running = { speed, until };
    if (!this.#page?.hidden) this.#worker.postMessage({ say: "run", speed, until });
  }

  pause() {
    this.#running = undefined;
    this.#worker.postMessage({ say: "pause" });
  }

  /** Pauses, and runs just this much further. */
  step(seconds: number) {
    this.#running = undefined;
    this.#worker.postMessage({ say: "step", seconds });
  }

  setSpeed(speed: number) {
    if (this.#running) this.#running.speed = speed;
    this.#worker.postMessage({ say: "speed", speed });
  }

  give(input: Input) {
    this.#worker.postMessage({ say: "give", input });
  }

  /** Back to the start, paused. */
  reset() {
    this.#running = undefined;
    this.#worker.postMessage({ say: "reset" });
  }

  save(id: string, name: string): Promise<Simulation> {
    return this.#ask((answer) => ({ say: "save", id, name, answer }));
  }

  /**
   * Looks for changes that keep these two pieces apart, and tries each in a run
   * of its own. It takes some seconds, and the worker answers nothing else
   * meanwhile. So give it a client of its own, and close that to stop it. `trying` hears what it does now, in words.
   */
  findFixes(pieces: [InstanceId, InstanceId], today: string, trying?: (text: string) => void): Promise<Fixes> {
    this.#running = undefined;
    return this.#ask((answer) => ({ say: "fix", pieces, today, answer }), trying);
  }

  /** Whether the two pieces stay apart with this other size, by the geometry alone. Many can be asked. */
  lookAtSize(pieces: [InstanceId, InstanceId], resized: Resized): Promise<Fit> {
    this.#running = undefined;
    return this.#ask((answer) => ({ say: "size", pieces, resized, in_a_run: false, answer }));
  }

  /** Tries this other size in a whole run. */
  trySize(pieces: [InstanceId, InstanceId], resized: Resized): Promise<Fix> {
    this.#running = undefined;
    return this.#ask((answer) => ({ say: "size", pieces, resized, in_a_run: true, answer }));
  }

  /** Tries a change that somebody else thought of, in a whole run. */
  tryChange(pieces: [InstanceId, InstanceId], change: Change, resized?: Resized): Promise<Fix> {
    this.#running = undefined;
    return this.#ask((answer) => ({ say: "change", pieces, change, ...(resized && { resized }), answer }));
  }

  /** The worker answers each question with its own kind of answer. */
  #ask<Kind extends Answer>(question: (answer: number) => ToTwin, trying?: Waits["trying"]): Promise<Kind> {
    const answer = ++this.#count;
    return new Promise((done, failed) => {
      this.#answers.set(answer, { done: done as (answer: Answer) => void, failed, trying });
      this.#worker.postMessage(question(answer));
    });
  }

  close() {
    clearInterval(this.#watch);
    this.#page?.removeEventListener("visibilitychange", this.#seen);
    for (const waits of this.#answers.values()) waits.failed(new Error("The simulation was closed."));
    this.#answers.clear();
    this.#worker.terminate();
  }
}
