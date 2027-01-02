import {
  DefaultIntrinsics,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import type { Shape3D } from "replicad";
import { INSIDE } from "./code-inside.ts";
import type { Engine } from "./engine.ts";
import { inspect, openStep } from "./open-step.ts";
import { Refused } from "./refused.ts";
import { steady } from "./steady.ts";
import type { Built, Jobs, Size } from "./wire.ts";

/*
 * Runs the code of a part, which an agent wrote, so it is taken for hostile.
 *
 * It runs in QuickJS, a JavaScript engine of its own inside WebAssembly. In
 * there is no network, no file, no page and no worker, because nobody put them
 * in. The one way out is `send`, which takes a text, and everything in it is
 * checked here: only the names in these lists can be called, and only with
 * numbers, texts, lists and shapes that were made here.
 */

const LIMITS = {
  /** What the code itself may hold, in MB. Shapes are in the CAD engine, which has its own limit. */
  memory_mb: 64,
  stack_kb: 512,
  seconds: 5,
  letters: 1_000_000,
  calls: 50_000,
  /** The longest text that one call may hand over. */
  message: 1_000_000,
  /** Lines, faces, shapes and all else that the CAD engine keeps for the code. At most 340 bytes of JavaScript each. */
  held: 1_000_000,
  sizes: 200,
  bodies: 1000,
};

/** In mm. The engine takes places closer than a hundredth of this for the same. */
const THINNEST = 1e-5;

const words = (text: string) => text.trim().split(/\s+/);

export const FUNCTIONS = words(`
  draw drawCircle drawEllipse drawPolysides drawRectangle drawRoundedRectangle drawSingleCircle drawSingleEllipse
  makeBaseBox makeBox makeCylinder makeSphere makeEllipsoid measureVolume`);

export const KINDS: Record<string, string[]> = {
  drawing: words(`clone cut fuse intersect fillet chamfer offset translate rotate scale mirror stretch sketchOnPlane`),
  pen: words(`
    movePointerTo lineTo line vLine hLine vLineTo hLineTo polarLineTo polarLine tangentLine threePointsArcTo
    threePointsArc sagittaArcTo sagittaArc vSagittaArc hSagittaArc bulgeArcTo bulgeArc vBulgeArc hBulgeArc
    tangentArcTo tangentArc ellipseTo ellipse halfEllipseTo halfEllipse bezierCurveTo quadraticBezierCurveTo
    cubicBezierCurveTo smoothSplineTo smoothSpline customCorner done close closeWithMirror closeWithCustomCorner`),
  sketch: words(`clone extrude revolve loftWith`),
  shape: words(`
    clone fuse cut intersect fillet chamfer shell draft simplify translate translateX translateY translateZ rotate
    mirror scale`),
};

export const FINDERS = words(`
  and either not inDirection ofLength ofCurveType parallelTo inPlane ofSurfaceType atAngleWith atDistance
  containsPoint near withinDistance inBox atPoint ofAngle`);

/** One value on its way out, as `INSIDE` packs it. */
type Packed = Record<string, unknown>;

/** The shapes that the code has made, by number. It only ever sees the numbers. */
export class Bench {
  readonly #engine: Engine;
  readonly #made: unknown[] = [undefined];
  readonly #at = new Map<unknown, number>();
  #calls = 0;
  /** How long the CAD engine has worked. */
  busy_ms = 0;
  /** Whether the CAD engine ran into a fault from which it does not recover. */
  broken = false;

  constructor(engine: Engine) {
    this.#engine = engine;
  }

  take(message: string): string {
    const start = performance.now();
    try {
      if (this.#engine.full()) throw new Refused("The CAD engine is out of memory.");
      if (++this.#calls > LIMITS.calls) throw new Refused(`The code asked for more than ${LIMITS.calls} steps.`);
      if (message.length > LIMITS.message) throw new Refused("One step was given too much at once.");
      const [at, name, given] = JSON.parse(message) as [unknown, unknown, unknown];
      if (typeof at !== "number" || typeof name !== "string" || !Array.isArray(given))
        throw new Refused("A step was not readable.");
      return JSON.stringify(this.#answer(this.#call(at, name, given)));
    } catch (error) {
      return JSON.stringify({ error: error instanceof Refused ? error.message : why(error) });
    } finally {
      this.busy_ms += performance.now() - start;
    }
  }

  shape(at: unknown): Shape3D {
    const made = typeof at === "number" ? this.#made[at] : undefined;
    if (this.#kindOf(made) !== "shape") {
      throw new Refused("`main` has to return a solid shape, or a list of { shape, name, colour }.");
    }
    if ((made as { _wrapped?: unknown })._wrapped === null)
      throw new Refused(`\`main\` returned a shape that ${USED_UP}`);
    return made as Shape3D;
  }

  #call(at: number, name: string, given: unknown[]): unknown {
    const { cad } = this.#engine;
    const target = at === 0 ? cad : this.#made[at];
    const allowed = at === 0 ? FUNCTIONS : (KINDS[this.#kindOf(target) ?? ""] ?? []);
    // Only names from the lists above get past this, so nothing that JavaScript itself hangs on every object does.
    if (!allowed.includes(name)) throw new Refused(`There is no \`${name}\` here.`);
    const method = (target as Record<string, unknown>)[name];
    if (typeof method !== "function") throw new Refused(`There is no \`${name}\` here.`);
    const values = given.map((v) => this.#unpack(v as Packed));
    try {
      return this.#solid(method.apply(target, values));
    } catch (error) {
      if (isFault(error)) this.broken = true;
      if (this.#engine.full()) throw new Refused("The CAD engine is out of memory.");
      throw new Refused(`\`${name}\` did not work here: ${error instanceof Refused ? error.message : why(error)}`);
    }
  }

  /** Refuses a shape with nothing in it. The engine makes them, and then fails or never ends when it has to measure one. */
  #solid(made: unknown): unknown {
    if (this.#kindOf(made) !== "shape") return made;
    let sides: number[] = [];
    try {
      const { width, height, depth } = (made as Shape3D).boundingBox;
      sides = [width, height, depth];
    } catch (error) {
      if (isFault(error)) throw error;
    }
    if (!sides.length) throw new Refused("nothing solid is left of the shape.");
    if (!sides.every((side) => side >= THINNEST)) {
      throw new Refused("the shape has no thickness. Give each side, radius and height a size above 0.");
    }
    return made;
  }

  #kindOf(value: unknown): keyof typeof KINDS | undefined {
    const { cad } = this.#engine;
    if (value instanceof cad.Drawing) return "drawing";
    if (value instanceof cad.DrawingPen) return "pen";
    if (value instanceof cad.Sketch || value instanceof cad.Sketches || value instanceof cad.CompoundSketch)
      return "sketch";
    if (value instanceof cad.Solid || value instanceof cad.Compound || value instanceof cad.CompSolid) return "shape";
    return undefined;
  }

  #answer(value: unknown): object {
    if (typeof value === "number") return { is: value };
    const kind = this.#kindOf(value);
    if (!kind) throw new Refused("This step gave something that is not a drawing, a sketch or a solid.");
    let at = this.#at.get(value);
    if (at === undefined) {
      at = this.#made.push(value) - 1;
      this.#at.set(value, at);
    }
    return { ref: at, kind };
  }

  #unpack(value: Packed, depth = 0): unknown {
    if (depth > 12 || typeof value !== "object" || value === null) throw new Refused("A value could not be read.");
    if (value.none === true) return undefined;
    if ("is" in value) {
      const { is } = value;
      if (typeof is === "number") {
        if (!Number.isFinite(is) || Math.abs(is) > 1e6) throw new Refused("A number is too large. Sizes are in mm.");
        return is;
      }
      if (is === null || typeof is === "boolean" || (typeof is === "string" && is.length < 100)) return is;
    }
    if ("ref" in value) {
      const made = this.#made[value.ref as number];
      if (typeof value.ref === "number" && made !== undefined) return made;
    }
    if (Array.isArray(value.list)) return value.list.map((v) => this.#unpack(v, depth + 1));
    if (Array.isArray(value.map)) {
      const made: Record<string, unknown> = Object.create(null);
      for (const [key, inner] of value.map as [string, Packed][]) {
        if (typeof key !== "string" || !/^[a-z]\w{0,40}$/i.test(key)) {
          throw new Refused("An option has a name that is not possible.");
        }
        made[key] = this.#unpack(inner, depth + 1);
      }
      return { ...made };
    }
    if (Array.isArray(value.find)) return this.#filter(value.find, depth + 1);
    throw new Refused("A value could not be read.");
  }

  /** Does on a real finder what the code's own filter did on a pretended one. */
  #filter(steps: unknown[], depth: number): (finder: unknown) => unknown {
    const ready = steps.map((step) => {
      const [name, given] = step as [string, Packed[]];
      if (!FINDERS.includes(name) || !Array.isArray(given)) throw new Refused("There is no such filter.");
      return [name, given.map((v) => this.#unpack(v, depth))] as const;
    });
    return (finder) => {
      for (const [name, values] of ready) {
        const method = (finder as Record<string, unknown>)[name];
        if (typeof method !== "function") throw new Refused(`There is no filter \`${name}\` for this.`);
        method.apply(finder, values);
      }
      return finder;
    };
  }
}

/** The engine stopped halfway, and not by throwing an error of its own. After that it may give wrong shapes, or none. */
const isFault = (error: unknown): boolean => error instanceof WebAssembly.RuntimeError || error instanceof RangeError;

/** replicad frees the old shape, which its own error does not explain. */
const USED_UP =
  "an earlier step has used up. Moving, turning, mirroring or scaling a shape replaces it. Write `shape.clone()` there to keep the old one.";

/** The engine throws numbers and objects of its own, which say nothing to people. */
function why(error: unknown): string {
  const text = error instanceof Error && !isFault(error) ? error.message : "";
  if (text === "This object has been deleted") return `it was given a shape that ${USED_UP}`;
  return /^[\x20-\x7e]{3,200}$/.test(text)
    ? text
    : "the CAD engine cannot make this shape. A radius may be too large, or two shapes may not meet.";
}

export async function build(
  engine: Engine,
  quick: () => Promise<QuickJSWASMModule>,
  { code, sizes = {}, date }: { code: string; sizes?: Record<string, number>; date: string },
): Promise<Built> {
  if (typeof code !== "string" || code.length > LIMITS.letters) throw new Refused("The code of this part is too long.");
  if (!DATE.test(date)) throw new Refused("Give the date as 2026-12-31.");
  const bench = new Bench(engine);
  // A new box for each part. It is thrown away whole, with all that the code left behind.
  const runtime = (await quick()).newRuntime();
  runtime.setMemoryLimit(LIMITS.memory_mb * 2 ** 20);
  runtime.setMaxStackSize(LIMITS.stack_kb * 1024);
  const start = performance.now();
  // The time that the CAD engine takes has a limit of its own.
  runtime.setInterruptHandler(() => engine.full() || performance.now() - start - bench.busy_ms > LIMITS.seconds * 1000);
  // The same code has to give the same part, so it cannot know the time.
  const box = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } });
  let made: [Size[], Shaped[], Built["mates"]];
  engine.keep.most = LIMITS.held;
  try {
    made = run(box, bench, code, sizes);
  } catch (error) {
    if (engine.full()) throw error;
    // If the box itself gave up, that is the code's doing, and the CAD engine knows nothing of it.
    throw new Refused(error instanceof Refused ? error.message : NESTED, bench.broken);
  }
  // The code may have caught the error and gone on.
  if (bench.broken) throw new Refused(FAULT, true);
  return finish(engine, ...made, date);
}

async function finish(
  engine: Engine,
  sizes: Size[],
  shapes: Shaped[],
  mates: Built["mates"],
  date: string,
): Promise<Built> {
  try {
    const step = await exportStep(engine, shapes, date);
    return { sizes, ...(mates && { mates }), step, opened: openStep(engine, step, undefined) };
  } catch (error) {
    if (engine.full()) throw error;
    throw new Refused(FAULT, !(error instanceof Refused));
  }
}

/** Takes over the bodies of a script, which has run somewhere else. */
export async function take(engine: Engine, { shapes, sizes, changed = {}, date }: Jobs["take"]["ask"]): Promise<Built> {
  if (!DATE.test(date)) throw new Refused("Give the date as 2026-12-31.");
  if (!shapes.length || shapes.length > LIMITS.bodies) {
    throw new Refused(`A script has to leave between 1 and ${LIMITS.bodies} bodies.`);
  }
  if (!Array.isArray(sizes)) throw new Refused("The sizes of this script cannot be read.");
  const read = readSizes(new Map(sizes.map((size: Partial<Size> | null) => [String(size?.id), size])), changed);
  engine.keep.most = LIMITS.held;
  const taken = shapes.map(({ brep, name, colour }, at): Shaped => {
    let shape: Shape3D;
    try {
      shape = engine.cad.deserializeShape(brep) as Shape3D;
    } catch (error) {
      if (engine.full()) throw error;
      throw new Refused(FAULT, true);
    }
    return { shape, ...described(name, colour, at) };
  });
  // Its figures would be off, or missing, and nothing would say so. Writing it to a file can hide a fault or bring one
  // out, so it is looked at before and after.
  const unsound = (name: string, why: string) =>
    new Refused(
      `The body "${name}" that this script leaves is not sound. ${why} Build it from simpler steps, or change the sizes where faces meet.`,
    );
  const apart = "Some of its faces do not meet, so its figures would be wrong.";
  for (const { shape, name } of taken) {
    const { closed, faults } = inspect(engine, shape);
    if (!closed) throw unsound(name, "Its surface has gaps, so it has no volume.");
    if (faults.length) throw unsound(name, apart);
  }
  const built = await finish(engine, read, taken, undefined, date);
  for (const { part, faults } of built.opened.bodies) if (faults.length) throw unsound(part ?? "", apart);
  return built;
}

const DATE = /^\d{4}-\d\d-\d\d$/;
const FAULT =
  "The CAD engine could not finish the part that this code describes. Try simpler shapes, or build it up one step at a time.";
const NESTED =
  "The code of this part was too much to run. It may hold lists or brackets that are nested thousands deep.";

interface Shaped {
  shape: Shape3D;
  name: string;
  colour?: string;
}

function run(
  box: QuickJSContext,
  bench: Bench,
  code: string,
  given: Record<string, number>,
): [Size[], Shaped[], Built["mates"]] {
  const text = (name: string, source: string, from: QuickJSHandle[] = []) => {
    const made = checked(box, box.evalCode(source, name, { type: "global" }));
    if (!from.length) return made;
    return checked(box, box.callFunction(made, box.undefined, from));
  };
  const send = box.newFunction("send", (message) => box.newString(bench.take(box.getString(message))));
  const lists = [KINDS, FINDERS, FUNCTIONS].map((list) => text("openform.js", `(${JSON.stringify(list)})`));
  const start = text("openform.js", INSIDE, [send, ...lists]);

  text("part.js", code);
  const found = text("openform.js", `JSON.stringify([typeof main, typeof sizes === "undefined" ? {} : sizes])`);
  const [main, listed] = JSON.parse(box.getString(found)) as [string, unknown];
  if (main !== "function") throw new Refused("The code has no function `main(cad, sizes)` that returns the part.");
  if (typeof listed !== "object" || listed === null || Array.isArray(listed))
    throw new Refused("`sizes` has to be a list by name.");
  const sizes = readSizes(new Map(Object.entries(listed)), given);
  const values = Object.fromEntries(sizes.map((s) => [s.id, s.value]));
  const named = text(
    "openform.js",
    `JSON.stringify(typeof mates === "function" ? mates(${JSON.stringify(values)}) : {})`,
  );
  const mates = readMates(JSON.parse(box.getString(named) ?? "null") as unknown);
  const end = text("openform.js", `(start) => start(${JSON.stringify(values)}, main)`, [start]);
  const answer = JSON.parse(box.getString(end)) as unknown;
  if (!Array.isArray(answer) || !answer.length || answer.length > LIMITS.bodies) {
    throw new Refused(`\`main\` has to return between 1 and ${LIMITS.bodies} shapes.`);
  }
  const shapes = answer.map((one: Record<string, unknown>, at): Shaped => {
    const { ref, name, colour, color } = one ?? {};
    // Else the colour is dropped without a word.
    if (color !== undefined) throw new Refused('A shape\'s colour goes in "colour", not "color".');
    return { shape: bench.shape(ref), ...described(name, colour, at) };
  });
  // The file would hold it once, and nobody would know where the other one went.
  if (new Set(shapes.map((s) => s.shape)).size < shapes.length) {
    throw new Refused("`main` returned the same shape twice. Move one of them, or return it once.");
  }
  return [sizes, shapes, mates];
}

/** The named points that other pieces are fixed to, checked. */
function readMates(listed: unknown): Built["mates"] {
  const all = typeof listed === "object" && listed !== null && !Array.isArray(listed) ? Object.entries(listed) : null;
  const point = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n));
  if (!all || all.length > LIMITS.sizes || !all.every(([, p]) => point(p)))
    throw new Refused("`mates(sizes)` has to return points by name, such as { hinge: [0, 0, 40] }.");
  return Object.fromEntries(all) as Built["mates"];
}

/** The name and the colour that the code gave a shape, checked. */
function described(name: unknown, colour: unknown, at: number): Omit<Shaped, "shape"> {
  if (colour !== undefined && !(typeof colour === "string" && /^#[0-9a-f]{6}$/i.test(colour))) {
    throw new Refused("A colour has to look like #ff8800.");
  }
  return {
    name: (typeof name === "string" && [...plain(name)].slice(0, 100).join("")) || `Part ${at + 1}`,
    ...(colour !== undefined && { colour }),
  };
}

/**
 * A text that people will read, without what hides or turns text. The engine
 * misreads some straight quotes, and a STEP file has codes that begin with a backslash.
 */
const plain = (text: string) =>
  text
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, "")
    .replace(/'/g, "’")
    .replace(/\\/g, "/")
    .trim();

type Result = ReturnType<QuickJSContext["evalCode"]>;

/** What the code gave, or an error that names the line. */
function checked(box: QuickJSContext, result: Result): QuickJSHandle {
  if (!result.error) return result.value;
  const thrown = box.dump(result.error) as unknown;
  const { name, message, stack } = (typeof thrown === "object" && thrown ? thrown : { message: thrown }) as Record<
    string,
    unknown
  >;
  // The code may throw anything, also things that fail when they are made into a text.
  const read = (value: unknown) => (["string", "number"].includes(typeof value) ? String(value) : "");
  const said = read(message).slice(0, 500);
  if (said === "interrupted") {
    throw new Refused(
      `The code of this part ran for more than ${LIMITS.seconds} seconds and was stopped. It may never end.`,
    );
  }
  if (said === "out of memory")
    throw new Refused(`The code of this part needs more than ${LIMITS.memory_mb} MB of memory.`);
  const [, line] = /part\.js:(\d+)/.exec(read(stack)) ?? [];
  const kind = read(name) && name !== "Error" ? `${read(name).slice(0, 40)}: ` : "";
  throw new Refused(
    `The code of this part has an error${line ? ` in line ${line}` : ""}: ${kind}${said || "it gave no reason."}`,
  );
}

/** The list of sizes in the code, with the values that were asked for. */
function readSizes(listed: Map<string, Partial<Size> | null>, given: Record<string, number>): Size[] {
  const all = [...listed];
  if (all.length > LIMITS.sizes) throw new Refused(`A part can have ${LIMITS.sizes} sizes at most.`);
  const sizes = all.map(([id, size]): Size => {
    if (!/^[a-z_]\w{0,40}$/i.test(id) || id === "__proto__")
      throw new Refused(`A size cannot be called "${id.slice(0, 50)}".`);
    const { label = id, value, min, max, unit = "mm" } = size ?? {};
    const real = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
    if (!real(value) || !real(min) || !real(max) || !(min <= value && value <= max)) {
      throw new Refused(`The size "${id}" needs a value, a min and a max, with the value between them.`);
    }
    if (typeof label !== "string" || !plain(label) || label.length > 100)
      throw new Refused(`The label of "${id}" is not possible.`);
    if (!["mm", "deg", "count"].includes(unit)) throw new Refused(`The unit of "${id}" has to be mm, deg or count.`);
    return { id, label: plain(label), value, min, max, unit };
  });
  for (const [id, value] of Object.entries(given)) {
    const size = sizes.find((s) => s.id === id);
    if (!size) throw new Refused(`This part has no size "${id.slice(0, 50)}".`);
    if (!(value >= size.min && value <= size.max)) {
      throw new Refused(`${size.label} has to be between ${size.min} and ${size.max}, and not ${value}.`);
    }
    size.value = value;
  }
  for (const { label, unit, value } of sizes) {
    if (unit === "count" && !Number.isInteger(value)) throw new Refused(`${label} has to be a whole number.`);
  }
  return sizes;
}

async function exportStep({ cad }: Engine, shapes: Shaped[], date: string): Promise<Uint8Array> {
  const list = shapes.map(({ shape, name, colour }) => ({ shape, name, color: colour ?? GREY }));
  const bytes = new Uint8Array(await cad.exportSTEP(list, { unit: "MM", modelUnit: "MM" }).arrayBuffer());
  // The engine breaks long names after so many bytes, also inside a letter. What follows then is no start of one.
  const whole = bytes.filter((byte, at) => byte !== 10 || ((bytes[at + 1] ?? 0) & 0xc0) !== 0x80);
  const file = new TextDecoder().decode(whole);
  return new TextEncoder().encode(
    tidy(
      withoutColour(
        steady(file),
        shapes.map((s) => s.colour === undefined),
      ),
      date,
    ),
  );
}

const GREY = "#b4b8bc";

/** replicad gives every shape a colour. This takes it from those that the code gave none, so that they can show their material. */
function withoutColour(step: string, bare: boolean[]): string {
  const given =
    /#\d+\s*=\s*MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION\([^;]*;\s*#\d+\s*=\s*STYLED_ITEM\([^;]*#(\d+)\s*\);\s*/g;
  // The colours come in any order. The bodies that they are for are numbered in the order of the shapes.
  const bodies = [...step.matchAll(given)].map(([, body]) => Number(body)).sort((a, b) => a - b);
  // One for each shape. If it is ever otherwise, grey is right enough.
  if (bodies.length !== bare.length) return step;
  return step.replace(given, (whole, body) => (bare[bodies.indexOf(Number(body))] ? "" : whole));
}

/** Puts right what the engine writes, so that the same part gives the same file. */
export function tidy(step: string, date: string): string {
  return (
    step
      .replace(/(FILE_NAME\('[^']*',\s*)'[^']*'/, (_, name: string) => `${name}'${date}T00:00:00'`)
      // replicad hands colours over as if they were linear light, so they come out too bright.
      .replace(/COLOUR_RGB\('',([^)]*)\)/g, (_, numbers: string) => {
        const back = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return `COLOUR_RGB('',${numbers.split(",").map((n) => back(Number(n)).toFixed(9))})`;
      })
  );
}
