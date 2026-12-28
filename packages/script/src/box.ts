import type { BoxFiles, FromBox, ToBox } from "./wire.ts";

export interface Loaded {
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

/** What a script left. All of it comes from the script, so whoever uses it checks it. */
export interface Scripted {
  sizes: unknown;
  shapes: { brep: string; name: string; colour?: string }[];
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

/** The longest script, and the most that it may leave, in letters. A body of 1000 faces takes about 2 million. */
const MOST_CODE = 1_000_000;
const MOST_ANSWER = 50_000_000;
/** What stands before the shapes: their names, the sizes, or what went wrong. */
const MOST_ABOUT = 200_000;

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

/**
 * Runs build123d scripts, one after another.
 *
 * A script runs in Python, in a worker, in a frame that has no origin and whose policy allows no network. So it
 * reaches neither the app nor the project, and its one way out is the text of its answer. The box starts with the
 * first script and goes after a while without any. It takes about 500 MB.
 */
export class ScriptBox {
  readonly #load: () => Promise<Loaded>;
  readonly #options: Required<ScriptOptions>;
  #open: Open | undefined;
  #turn: Turn | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #count = 0;
  /** Goes up when all that waits is given up. */
  #round = 0;

  constructor(load: () => Promise<Loaded>, options: ScriptOptions = {}) {
    this.#load = load;
    this.#options = { idle_s: 15, load_s: 90, ...options };
  }

  get running() {
    return this.#open !== undefined;
  }

  /** `seconds` counts from when the script begins, and `slow` is what to say after that. */
  run(
    { code, sizes = {} }: { code: string; sizes?: Record<string, number> },
    seconds = 60,
    stop?: AbortSignal,
    slow = `The script took longer than ${seconds} seconds and was stopped. It may never end.`,
  ): Promise<Scripted> {
    const round = this.#round;
    const turn = this.#queue.then(async () => {
      if (stop?.aborted || round !== this.#round) throw new ScriptProblem("stopped", STOPPED);
      if (code.length > MOST_CODE) throw new ScriptProblem("refused", "The script of this part is too long.");
      clearTimeout(this.#timer);
      const cancel = () => this.#end(new ScriptProblem("stopped", STOPPED));
      stop?.addEventListener("abort", cancel, { once: true });
      try {
        return read(await this.#answer({ code, sizes }, seconds, slow));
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

  /** Takes the box away with the script that it is on, and gives up all that wait. The next one gets a new box, which no script has touched. */
  end() {
    this.#round++;
    this.#end(new ScriptProblem("stopped", STOPPED));
  }

  #answer(asked: { code: string; sizes: Record<string, number> }, seconds: number, slow: string): Promise<string> {
    const id = ++this.#count;
    return new Promise<string>((done, failed) => {
      this.#turn = { id, done, failed };
      const { load_s } = this.#options;
      const late = (after: number, text: string) => {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.#end(new ScriptProblem("too_slow", text)), after * 1000);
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
      const { frame: address, worker, files } = await this.#load();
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
        port.postMessage({ files } satisfies ToBox, Object.values(files));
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
        setTimeout(() => {
          port.close();
          frame.remove();
        }, 100);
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
      this.#end(new ScriptProblem("crashed", FAULT));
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
const FAULT =
  "Python stopped while it ran the script of this part. Try simpler shapes, or build the part up one step at a time.";

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The script's own words, on one line and without characters that hide or turn text. */
const plain = (text: string, most: number) => {
  const line = text
    .slice(0, 5000)
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim();
  return line.length > most ? `${line.slice(0, most)} …` : line;
};

const TEXTS = ["id", "label", "unit"];
const NUMBERS = ["value", "min", "max"];

/** Only flat texts and numbers go on. Whether they make sense is checked where the sizes are used. */
function sizesOf(given: unknown): Record<string, string | number>[] {
  if (!Array.isArray(given) || given.length > 1000) throw new ScriptProblem("crashed", FAULT);
  return given.map((size: unknown) =>
    Object.fromEntries(
      Object.entries(isObject(size) ? size : {}).filter(
        (entry): entry is [string, string | number] =>
          (TEXTS.includes(entry[0]) && typeof entry[1] === "string") ||
          (NUMBERS.includes(entry[0]) && typeof entry[1] === "number"),
      ),
    ),
  );
}

/**
 * Reads the answer, or throws what the script did wrong. It is a line of JSON, and behind it the shapes, whose
 * lengths are in that line. The script can write all of it, so only a short text is ever taken apart: a long one of
 * nothing but brackets would take gigabytes.
 */
export function read(answer: string): Scripted {
  const end = answer.indexOf("\n");
  const line = end < 0 ? answer : answer.slice(0, end);
  if (answer.length > MOST_ANSWER || line.length > MOST_ABOUT) {
    throw new ScriptProblem("refused", "The part of this script has too much detail to take over. Simplify it.");
  }
  let given: unknown;
  try {
    given = JSON.parse(line);
  } catch {
    // Said below.
  }
  if (isObject(given) && typeof given.problem === "string") {
    const where = Number.isInteger(given.line) ? ` in line ${given.line}` : "";
    const said = plain(given.problem, 500).replace(/[.\s]+$/, "");
    throw new ScriptProblem("refused", `The script of this part has an error${where}. Python says: “${said}”.`);
  }
  const bodies = isObject(given) && Array.isArray(given.bodies) ? given.bodies : undefined;
  if (!bodies) throw new ScriptProblem("crashed", FAULT);
  let at = end + 1;
  const shapes = bodies.map((body: unknown) => {
    if (
      !isObject(body) ||
      typeof body.letters !== "number" ||
      !Number.isInteger(body.letters) ||
      body.letters < 0 ||
      typeof body.name !== "string" ||
      (body.colour !== undefined && typeof body.colour !== "string")
    ) {
      throw new ScriptProblem("crashed", FAULT);
    }
    const brep = answer.slice(at, at + body.letters);
    at += body.letters;
    return { brep, name: body.name, ...(body.colour !== undefined && { colour: body.colour }) };
  });
  if (end < 0 || at !== answer.length) throw new ScriptProblem("crashed", FAULT);
  return { sizes: sizesOf((given as Record<string, unknown>).sizes), shapes };
}
