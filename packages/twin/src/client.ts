import type { Input, Simulation } from "@openform/contracts";
import type { Frame, Setup } from "./twin.ts";
import type { FromTwin, Pace, ToTwin } from "./wire.ts";

/** The part of a `Worker` that this uses. */
export interface WorkerLike {
  postMessage(message: ToTwin): void;
  onmessage: ((event: { data: FromTwin }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  terminate(): void;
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
  #count = 0;

  /** `new TwinClient(new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }), listener)` */
  constructor(worker: WorkerLike, listener: Listener) {
    this.#worker = worker;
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

  open(setup: Setup) {
    this.#worker.postMessage({ say: "open", setup });
  }

  /** `speed` is simulated seconds for each real one. A saved run stops at its end. Live, it goes on until it is stopped. */
  run(speed = 1, until: "its_end" | "stopped" = "its_end") {
    this.#worker.postMessage({ say: "run", speed, until });
  }

  pause() {
    this.#worker.postMessage({ say: "pause" });
  }

  /** Pauses, and runs just this much further. */
  step(seconds: number) {
    this.#worker.postMessage({ say: "step", seconds });
  }

  setSpeed(speed: number) {
    this.#worker.postMessage({ say: "speed", speed });
  }

  give(input: Input) {
    this.#worker.postMessage({ say: "give", input });
  }

  /** Back to the start, paused. */
  reset() {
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
    for (const waits of this.#answers.values()) waits.failed(new Error("The simulation was closed."));
    this.#answers.clear();
    this.#worker.terminate();
  }
}
