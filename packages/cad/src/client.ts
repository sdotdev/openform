import type { FromCad, Job, JobName, Result, ToCad } from "./wire.ts";

/** The part of a `Worker` that this uses. */
export interface CadWorker {
  postMessage(message: ToCad): void;
  // biome-ignore lint/suspicious/noExplicitAny: a browser's own Worker says it this way
  onmessage: ((event: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: the same
  onerror: ((event: any) => void) | null;
  terminate(): void;
}

export interface CadOptions {
  /** How long the worker waits for more to do before it is stopped, in seconds. */
  idle_s?: number;
  /** How long the engine may take to load, in seconds. */
  load_s?: number;
  /** An idle worker that holds more than this is stopped at once, because the engine never gives memory back. */
  keep_mb?: number;
}

/** A job that did not work out, in plain words that are ready to show. */
export class CadProblem extends Error {
  override name = "CadProblem";
  readonly kind: "refused" | "too_slow" | "crashed" | "stopped";
  constructor(kind: CadProblem["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

interface Waiting {
  message: ToCad;
  seconds: number;
  slow: string | undefined;
  done(answer: Result<JobName>): void;
  failed(problem: CadProblem): void;
}

/**
 * The CAD engine, seen from the page.
 *
 * The worker starts with the first job and stops after a while without any. A
 * crash or a job that never ends takes only the worker with it. The next job gets
 * a new one.
 */
export class CadClient {
  readonly #make: () => CadWorker;
  readonly #options: Required<CadOptions>;
  readonly #queue: Waiting[] = [];
  #worker: CadWorker | undefined;
  #now: Waiting | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #count = 0;
  #closed = false;
  #engine_mb = 0;

  /** `new CadClient(() => new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }))` */
  constructor(make: () => CadWorker, options: CadOptions = {}) {
    this.#make = make;
    this.#options = { idle_s: 120, load_s: 60, keep_mb: 400, ...options };
  }

  /** What the engine holds, in MB. Zero when it does not run. */
  get engine_mb() {
    return this.#engine_mb;
  }

  /** Jobs run one after another. `seconds` counts from when this one begins, and `slow` is what to say after that. */
  run<N extends JobName>(
    job: Extract<Job, { job: N }>,
    seconds = 60,
    stop?: AbortSignal,
    slow?: string,
  ): Promise<Result<N>> {
    if (this.#closed) return Promise.reject(new CadProblem("stopped", "The CAD engine was closed."));
    return new Promise((done, failed) => {
      const waiting: Waiting = {
        message: { ...job, id: ++this.#count } as ToCad,
        seconds,
        slow,
        done: (answer) => {
          stop?.removeEventListener("abort", cancel);
          (done as Waiting["done"])(answer);
        },
        failed: (problem) => {
          stop?.removeEventListener("abort", cancel);
          failed(problem);
        },
      };
      // It holds the file, so it goes when the job is over. The signal may live much longer.
      const cancel = () => this.#cancel(waiting);
      if (stop?.aborted) {
        failed(new CadProblem("stopped", "The CAD work was stopped."));
        return;
      }
      stop?.addEventListener("abort", cancel, { once: true });
      this.#queue.push(waiting);
      this.#next();
    });
  }

  /** Stops the engine, and everything that waits for it. */
  close() {
    this.#closed = true;
    this.#stop();
    for (const waiting of [this.#now, ...this.#queue.splice(0)]) {
      waiting?.failed(new CadProblem("stopped", "The CAD engine was closed."));
    }
    this.#now = undefined;
  }

  #next() {
    if (this.#now) return;
    clearTimeout(this.#timer);
    this.#now = this.#queue.shift();
    if (!this.#now) {
      if (!this.#worker) return;
      if (this.#engine_mb > this.#options.keep_mb) this.#stop();
      else this.#timer = setTimeout(() => this.#stop(), this.#options.idle_s * 1000);
      return;
    }
    try {
      const worker = this.#worker ?? this.#start();
      this.#load();
      worker.postMessage(this.#now.message);
    } catch (error) {
      this.#end("crashed", `The CAD engine could not start${because(error)}. Try again.`);
    }
  }

  #load() {
    const { load_s } = this.#options;
    const text = `The CAD engine did not start within ${load_s} seconds. Try again.`;
    this.#timer = setTimeout(() => this.#end("too_slow", text), load_s * 1000);
  }

  #start(): CadWorker {
    const worker = this.#make();
    this.#worker = worker;
    worker.onmessage = ({ data }: { data: FromCad }) => {
      const now = this.#now;
      // A worker that was stopped can still have a message under way.
      if (worker !== this.#worker || data.id !== now?.message.id) return;
      clearTimeout(this.#timer);
      if (data.say === "loading") return this.#load();
      if (data.say === "started") {
        const text =
          now.slow ??
          (now.message.job === "build" || now.message.job === "take"
            ? `The code of this part took longer than ${now.seconds} seconds and was stopped. It may never end, or the part may have too much detail.`
            : `The CAD engine was stopped, because this took longer than ${now.seconds} seconds. The part may have too much detail, or its file may be damaged.`);
        this.#timer = setTimeout(() => this.#end("too_slow", text), now.seconds * 1000);
        return;
      }
      this.#engine_mb = data.engine_mb;
      if (data.say === "failed" && data.broken) return this.#end("crashed", data.message);
      this.#now = undefined;
      if (data.say === "done") now.done(data.answer);
      else now.failed(new CadProblem("refused", data.message));
      this.#next();
    };
    worker.onerror = (event: { message?: string }) => {
      if (worker !== this.#worker) return;
      this.#end("crashed", `The CAD engine stopped by itself${because(event)}. Nothing in the project has changed.`);
    };
    return worker;
  }

  /** Ends the worker with the job that it was on. Those that wait get a new worker. */
  #end(kind: CadProblem["kind"], message: string) {
    this.#stop();
    const now = this.#now;
    this.#now = undefined;
    now?.failed(new CadProblem(kind, message));
    this.#next();
  }

  #cancel(waiting: Waiting) {
    if (waiting === this.#now) return this.#end("stopped", "The CAD work was stopped.");
    const at = this.#queue.indexOf(waiting);
    if (at < 0) return;
    this.#queue.splice(at, 1);
    waiting.failed(new CadProblem("stopped", "The CAD work was stopped."));
  }

  #stop() {
    clearTimeout(this.#timer);
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#engine_mb = 0;
  }
}

function because(error: unknown): string {
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message ? `: ${message.replace(/\.$/, "")}` : "";
}
