import type { BoxFiles, FromBox, Kind, ToBox } from "./wire.ts";

export interface Loaded {
  kind: Kind;
  /** The address of `frame.html`. */
  frame: string;
  worker: string;
  files: BoxFiles;
}

export interface ScriptOptions {
  /** How long the box waits for another script before it is taken away with all that it holds, in seconds. */
  idle_s?: number;
  /** How long the box may take to start, in seconds. */
  load_s?: number;
}

/** A script that did not work out, in plain words that are ready to show. */
export class ScriptProblem extends Error {
  override name = "ScriptProblem";
  readonly kind: "refused" | "too_slow" | "crashed" | "stopped";
  constructor(kind: ScriptProblem["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

/** The longest script, in letters. */
const MOST_CODE = 1_000_000;
/** The longest text of an answer that is ever taken apart. One of nothing but brackets would take gigabytes. */
export const MOST_ABOUT = 200_000;

/**
 * How long after a box was taken away the next one starts, in seconds. A worker that is in the middle of a script ends
 * a little later than it is told to. On a Mac, WebKit kept 1.3 GB for good when a new box started meanwhile.
 */
const SETTLE_S = 1;
/** The last box that was taken away, of any kind, is gone. */
let gone: Promise<unknown> = Promise.resolve();
const after = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));

interface Open {
  frame: HTMLIFrameElement;
  send(message: ToBox, move?: Transferable[]): void;
  /** Settles when the box is ready. */
  ready: Promise<void>;
  /** What the box still says is heard by nobody, and not by the next one. */
  close(): void;
}

interface Turn {
  id: number;
  done(answer: string): void;
  failed(problem: ScriptProblem): void;
}

/** What a kind of script is for, in words. */
export interface Words {
  /** Such as "part". */
  what: string;
  /** Why it may have failed when Python itself does. */
  fault: string;
}

/**
 * Runs scripts of one kind, one after another.
 *
 * A script runs in Python, in a worker, in a frame that has no origin and whose policy allows no network. So it
 * reaches neither the app nor the project, and its one way out is the text of its answer. The box starts with the
 * first script and goes after a while without any.
 *
 * A script can change the Python that the next one gets. So each `owner`, such as a project, gets a box that no script
 * of another has touched, one after another.
 */
export class Box {
  readonly #words: Words;
  readonly #load: () => Promise<Loaded>;
  readonly #options: Required<ScriptOptions>;
  #open: Open | undefined;
  #turn: Turn | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #count = 0;
  /** Whose scripts the box that is there has run. */
  #owner: object | undefined;
  /** How often each owner gave up all that waits. */
  readonly #rounds = new WeakMap<object, number>();

  constructor(words: Words, load: () => Promise<Loaded>, options: ScriptOptions = {}) {
    this.#words = words;
    this.#load = load;
    this.#options = { idle_s: 15, load_s: 90, ...options };
  }

  get running() {
    return this.#open !== undefined;
  }

  /** The answer is the script's, so whoever reads it checks it. `given` goes in beside the code. `seconds` counts from when the script begins, and `slow` is what to say then. */
  ask(
    { code, given }: { code: string; given: object },
    seconds = 60,
    stop?: AbortSignal,
    slow = `The script took longer than ${seconds} seconds and was stopped. It may never end.`,
    owner: object = this,
  ): Promise<string> {
    const { what } = this.#words;
    const round = this.#rounds.get(owner);
    const turn = this.#queue.then(async () => {
      if (stop?.aborted || round !== this.#rounds.get(owner)) throw new ScriptProblem("stopped", STOPPED);
      if (code.length > MOST_CODE) throw new ScriptProblem("refused", `The script of this ${what} is too long.`);
      clearTimeout(this.#timer);
      if (this.#owner !== owner) this.#end();
      this.#owner = owner;
      const cancel = () => this.#end(new ScriptProblem("stopped", STOPPED));
      stop?.addEventListener("abort", cancel, { once: true });
      try {
        return await this.#answer({ code, given }, seconds, slow);
      } finally {
        stop?.removeEventListener("abort", cancel);
        clearTimeout(this.#timer);
        if (this.#open) this.#timer = setTimeout(() => this.#end(), this.#options.idle_s * 1000);
      }
    });
    this.#queue = turn.catch(() => {});
    // One that still waits does not wait on to be stopped.
    const stopped = new Promise<never>((_, failed) => {
      stop?.addEventListener("abort", () => failed(new ScriptProblem("stopped", STOPPED)), { once: true });
    });
    return Promise.race([turn, stopped]);
  }

  /** Takes the owner's box away with the script that it is on, and gives up all of the owner's that wait. The next one gets a new box, which no script has touched. */
  end(owner: object = this) {
    this.#rounds.set(owner, (this.#rounds.get(owner) ?? 0) + 1);
    if (this.#owner === owner) this.#end(new ScriptProblem("stopped", STOPPED));
  }

  #answer(asked: { code: string; given: object }, seconds: number, slow: string): Promise<string> {
    const id = ++this.#count;
    return new Promise<string>((done, failed) => {
      this.#turn = { id, done, failed };
      const { load_s } = this.#options;
      const late = (in_s: number, text: string) => {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.#end(new ScriptProblem("too_slow", text)), in_s * 1000);
      };
      late(load_s, `Python did not start within ${load_s} seconds. Try again.`);
      this.#open ??= this.#start();
      const open = this.#open;
      open.ready.then(
        () => {
          // It may have been stopped meanwhile.
          if (this.#open !== open || this.#turn?.id !== id) return;
          late(seconds, slow);
          open.send({ id, ...asked });
        },
        (error: Error) => {
          if (this.#open === open) this.#end(new ScriptProblem("crashed", `Python could not start: ${error.message}`));
        },
      );
    });
  }

  #start(): Open {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Runs a script";
    // Without `allow-same-origin` it has no origin: not the app's storage, not its pages, not its messages.
    frame.setAttribute("sandbox", "allow-scripts");
    const { port1: port, port2 } = new MessageChannel();
    let deafen = () => {};
    const ready = (async () => {
      const [{ frame: address, kind, worker, files }] = await Promise.all([this.#load(), gone]);
      // It may have been stopped meanwhile. A frame that nobody knows would hold its memory for good.
      if (this.#open?.frame !== frame) throw new Error("it was stopped");
      const loaded = new Promise<void>((done) => {
        const hear = ({ source, data }: MessageEvent) => {
          if (source === frame.contentWindow && data === "ready") done();
        };
        deafen = () => removeEventListener("message", hear);
        addEventListener("message", hear);
      });
      // Its own policy comes with it, and the app's policy stays as strict as it is.
      frame.src = address;
      document.body.append(frame);
      await loaded;
      deafen();
      await new Promise<void>((done, failed) => {
        port.onmessage = ({ data }: MessageEvent<FromBox>) => {
          if (data?.say === "ready") done();
          else failed(new Error(data?.say === "ended" ? data.why : "it gave no answer"));
        };
        frame.contentWindow?.postMessage(worker, "*", [port2]);
        port.postMessage({ files, kind } satisfies ToBox, Object.values(files));
      });
      port.onmessage = ({ data }: MessageEvent<FromBox>) => this.#hear(data);
    })();
    return {
      frame,
      ready,
      send: (message) => port.postMessage(message),
      close: () => {
        // What the box still says is not heard. The next one has a port of its own.
        port.onmessage = null;
        deafen();
        port.postMessage({ end: true } satisfies ToBox);
        // The frame needs a moment to hear it.
        const removed = after(0.1).then(() => {
          port.close();
          frame.remove();
        });
        gone = Promise.all([gone, removed.then(() => after(SETTLE_S))]);
      },
    };
  }

  #hear(data: FromBox) {
    const turn = this.#turn;
    // Whatever was not asked for ends the box, so that a script cannot keep the page busy.
    if (turn && data?.say === "done" && data.id === turn.id && typeof data.answer === "string") {
      this.#turn = undefined;
      turn.done(data.answer);
    } else {
      this.#end(new ScriptProblem("crashed", this.#words.fault));
    }
  }

  #end(problem = new ScriptProblem("stopped", STOPPED)) {
    clearTimeout(this.#timer);
    this.#open?.close();
    this.#open = undefined;
    const turn = this.#turn;
    this.#turn = undefined;
    turn?.failed(problem);
  }
}

const STOPPED = "The script was stopped.";
export const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** The script's own words, on one line and without characters that hide or turn text. */
export const plain = (text: string, most: number) => {
  const line = text
    .slice(0, 5000)
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim();
  return line.length > most ? `${line.slice(0, most)} …` : line;
};

export const tooMuch = (what: string) =>
  new ScriptProblem("refused", `The ${what} of this script has too much detail to take over. Simplify it.`);

/** The first line of an answer, or the text of a mistake that the script made, which is thrown. */
export function taken(line: string, what: string): Record<string, unknown> | undefined {
  if (line.length > MOST_ABOUT) throw tooMuch(what);
  let given: unknown;
  try {
    given = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isObject(given)) return undefined;
  if (typeof given.problem === "string") {
    const where = Number.isInteger(given.line) ? ` in line ${given.line}` : "";
    const said = plain(given.problem, 500).replace(/[.\s]+$/, "");
    throw new ScriptProblem("refused", `The script of this ${what} has an error${where}. Python says: “${said}”.`);
  }
  return given;
}
