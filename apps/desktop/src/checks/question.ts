// What an agent can ask of the checks that run in this window. A question comes from outside, so all of it is read.

import { type Code, LANGUAGES } from "../cad/build";
import type { Point } from "../cad/files";
import type { Carried } from "./balance";
import type { Cut } from "./picture";
import type { Talk } from "./run";

export type PartCode = Code;

export type Question =
  /** With `code`, a script in SKiDL is read into what it would change, and the wiring is checked with that in it. */
  | { check: "wiring"; code?: string }
  | ({ check: "shape"; cut?: Cut } & PartCode)
  /** Builds the code as `shape` does, and keeps it as the part's shape. A part that is not there is made. */
  | ({ check: "save_shape"; part_id?: string; name?: string; at?: Point[]; cut?: Cut } & PartCode)
  /** Puts a piece somewhere else, or draws the product with a joint at another position. All that hangs on it comes along. */
  | { check: "move"; piece: string; to: Point }
  | { check: "move"; joint: string; to: number }
  /** A brief block, which takes the place of the Brief. */
  | { check: "brief"; brief: Record<string, unknown> }
  /** A design block, added to the project at once. */
  | { check: "design"; design: Record<string, unknown> }
  /** The whole product, with every piece where it stands. */
  | { check: "look"; cut?: Cut; joints?: Record<string, number> }
  /** Compiles the sketch of the open project. */
  | { check: "build" }
  /** `shapes` puts new code in the place of what a part has, only for this check. */
  | { check: "fit"; shapes?: ({ part_id: string } & PartCode)[] }
  /** Whether the product as it is saved could be printed and put together. */
  /** `carries` is weight that the product lifts or holds. */
  | { check: "verify"; carries?: Carried[] }
  /** Without an id it is the first run of the project, or the one that openform would set up. */
  | { check: "run"; simulation_id?: string; talk?: Talk[] };

/** The question is not one that can be answered. The text says what to do. */
export class BadQuestion extends Error {}

/** Each needs a run of the CAD engine, and all of them have 3 minutes together. */
const MOST_SHAPES = 20;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The longest code, in letters. What brings the question here may allow less. */
const MOST_CODE = 200_000;

function codeText(code: unknown): string {
  if (typeof code !== "string" || !code.trim()) throw new BadQuestion('Give the code as text, in "code".');
  if (code.length > MOST_CODE) throw new BadQuestion(`The code can have ${MOST_CODE} letters at most.`);
  return code;
}

function partCode({ code: given, language = "part code", sizes }: Record<string, unknown>): PartCode {
  const code = codeText(given);
  const known = LANGUAGES.find((one) => one === language);
  if (!known) throw new BadQuestion(`"language" has to be one of: ${LANGUAGES.join(", ")}.`);
  if (sizes === undefined) return { code, language: known };
  if (!isObject(sizes) || !Object.values(sizes).every(Number.isFinite))
    throw new BadQuestion('"sizes" has to give a number for each size, such as {"width": 60}.');
  return { code, language: known, sizes: sizes as Record<string, number> };
}

const MOST_PIECES = 100;

function jointsOf(joints: unknown): { joints?: Record<string, number> } {
  if (joints === undefined) return {};
  if (!isObject(joints) || !Object.values(joints).every((n) => Number.isFinite(n)))
    throw new BadQuestion('"joints" needs the names of joints, each with the degrees or mm to move it to.');
  return { joints: joints as Record<string, number> };
}

function cutOf(cut: unknown): { cut?: Cut } {
  if (cut === undefined) return {};
  const { across, at } = isObject(cut) ? cut : {};
  const axis = (["width", "depth", "height"] as const).find((one) => one === across);
  if (!axis || typeof at !== "number" || !(at >= 0 && at <= 100))
    throw new BadQuestion('"cut" needs "across" ("width", "depth" or "height") and "at", from 0 to 100.');
  return { cut: { across: axis, at } };
}

const isPoint = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 100_000);

function saveShape(asked: Record<string, unknown>): Question {
  const { part_id, name, at } = asked;
  const said = (value: unknown): value is string => typeof value === "string" && !!value.trim();
  if (part_id !== undefined && !said(part_id)) throw new BadQuestion('"part_id" has to be text.');
  if (name !== undefined && (!said(name) || name.length > 100))
    throw new BadQuestion('"name" has to be text of 100 letters at most.');
  if (part_id === undefined && name === undefined) throw new BadQuestion('Say which part: its "part_id", or a "name".');
  if (at !== undefined && !(Array.isArray(at) && at.length <= MOST_PIECES && at.every(isPoint)))
    throw new BadQuestion('"at" has to be a list with [x, y, z] in mm for each piece, such as [[0, 0, 0]].');
  return {
    check: "save_shape",
    ...partCode(asked),
    ...cutOf(asked.cut),
    ...(part_id !== undefined && { part_id }),
    ...(name !== undefined && { name: name.trim() }),
    ...(at !== undefined && { at: at as Point[] }),
  };
}

const MOST_STEPS = 50;
const MOST_STEP_TEXT = 500;

/** The steps of a talk with the board. */
function talkOf(asked: unknown): Talk[] {
  const bad = () =>
    new BadQuestion(
      `"talk" has to be a list of at most ${MOST_STEPS} steps, each with "send", "expect" or both, as text of at most ${MOST_STEP_TEXT} letters.`,
    );
  if (!Array.isArray(asked) || asked.length > MOST_STEPS) throw bad();
  return asked.map((step) => {
    const { send, expect } = (step ?? {}) as Record<string, unknown>;
    const texts = [send, expect].filter((t) => t !== undefined);
    if (!texts.length || !texts.every((t) => typeof t === "string" && t.length > 0 && t.length <= MOST_STEP_TEXT))
      throw bad();
    return {
      ...(send !== undefined && { send: send as string }),
      ...(expect !== undefined && { expect: expect as string }),
    };
  });
}

export function readQuestion(asked: unknown): Question {
  if (!isObject(asked)) throw new BadQuestion("The question has to be an object.");
  switch (asked.check) {
    case "wiring": {
      const { code, language = "SKiDL" } = asked;
      if (code === undefined) return { check: "wiring" };
      if (language !== "SKiDL") throw new BadQuestion('"language" has to be "SKiDL" for the wiring.');
      return { check: "wiring", code: codeText(code) };
    }
    case "shape":
      return { check: "shape", ...partCode(asked), ...cutOf(asked.cut) };
    case "save_shape":
      return saveShape(asked);
    case "brief":
      if (!isObject(asked.brief)) throw new BadQuestion('Give the brief as an object, in "brief".');
      return { check: "brief", brief: asked.brief };
    case "design":
      if (!isObject(asked.design)) throw new BadQuestion('Give the design as an object, in "design".');
      return { check: "design", design: asked.design };
    case "move": {
      const { piece, joint, to } = asked;
      if (typeof piece === "string" && joint === undefined && isPoint(to)) return { check: "move", piece, to };
      if (typeof joint === "string" && piece === undefined && typeof to === "number" && Number.isFinite(to))
        return { check: "move", joint, to };
      throw new BadQuestion('Give "piece" with "to" as [x, y, z] in mm, or "joint" with "to" as degrees or mm.');
    }
    case "look":
      return { check: "look", ...cutOf(asked.cut), ...jointsOf(asked.joints) };
    case "build":
      return { check: "build" };
    case "verify": {
      const { carries } = asked;
      if (carries === undefined) return { check: "verify" };
      const fine = (c: unknown): c is Carried =>
        isObject(c) && typeof c.piece === "string" && typeof c.grams === "number" && c.grams > 0;
      if (!Array.isArray(carries) || !carries.every(fine))
        throw new BadQuestion('Give "carries" as a list of { "piece": name, "grams": number }.');
      return { check: "verify", carries };
    }
    case "fit": {
      const { shapes } = asked;
      if (shapes === undefined) return { check: "fit" };
      if (!Array.isArray(shapes) || !shapes.every(isObject)) throw new BadQuestion('"shapes" has to be a list.');
      if (shapes.length > MOST_SHAPES) throw new BadQuestion(`Give at most ${MOST_SHAPES} shapes at once.`);
      const read = shapes.map((shape) => {
        if (typeof shape.part_id !== "string")
          throw new BadQuestion('Each of "shapes" needs the "part_id" of its part.');
        return { part_id: shape.part_id, ...partCode(shape) };
      });
      if (new Set(read.map((s) => s.part_id)).size !== read.length)
        throw new BadQuestion('A part is in "shapes" twice. Give its code once.');
      return { check: "fit", shapes: read };
    }
    case "run": {
      const { simulation_id } = asked;
      if (simulation_id !== undefined && typeof simulation_id !== "string")
        throw new BadQuestion('"simulation_id" has to be text.');
      const talk = asked.talk === undefined ? undefined : talkOf(asked.talk);
      return { check: "run", ...(simulation_id !== undefined && { simulation_id }), ...(talk && { talk }) };
    }
    default:
      throw new BadQuestion(
        "There is no such check. There are: wiring, shape, save_shape, brief, design, move, look, fit, verify, run, build.",
      );
  }
}
