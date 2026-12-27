import type { Input, Simulation } from "@openform/contracts";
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

/** A twin in a web worker, seen from the page. */
export class TwinClient {
  readonly #worker: WorkerLike;
  readonly #answers = new Map<number, { done(simulation: Simulation): void; failed(error: Error): void }>();
  readonly #page: PageLike | undefined;
  #count = 0;
  /** What runs, or goes on as soon as the page can be seen again. */
  #running: { speed: number; until: "its_end" | "stopped" } | undefined;

  /** `new TwinClient(new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }), listener)` */
  constructor(worker: WorkerLike, listener: Listener, page: PageLike | undefined = globalThis.document) {
    this.#worker = worker;
    this.#page = page;
    page?.addEventListener("visibilitychange", this.#seen);
    worker.onmessage = ({ data }) => {
      if (data.say === "frame") listener.frame(data.frame, data.pace);
      else if (data.say === "saved") {
        this.#answers.get(data.answer)?.done(data.simulation);
        this.#answers.delete(data.answer);
      } else if (data.say === "failed") {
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

  /** Nobody watches a hidden page, so the run waits and leaves the computer alone. */
  readonly #seen = () => {
    if (!this.#running) return;
    if (this.#page?.hidden) this.#worker.postMessage({ say: "pause" });
    else this.#worker.postMessage({ say: "run", ...this.#running });
  };

  open(setup: Setup) {
    this.#running = undefined;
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
    const answer = ++this.#count;
    return new Promise((done, failed) => {
      this.#answers.set(answer, { done, failed });
      this.#worker.postMessage({ say: "save", id, name, answer });
    });
  }

  close() {
    this.#page?.removeEventListener("visibilitychange", this.#seen);
    for (const waits of this.#answers.values()) waits.failed(new Error("The simulation was closed."));
    this.#answers.clear();
    this.#worker.terminate();
  }
}
