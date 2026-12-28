// What an agent can ask of the checks that run in this window. A question comes from outside, so all of it is read.

import { type Code, LANGUAGES } from "../cad/build";

export type PartCode = Code;

export type Question =
  /** With `code`, a script in SKiDL is read into what it would change, and the wiring is checked with that in it. */
  | { check: "wiring"; code?: string }
  | ({ check: "shape" } & PartCode)
  /** `shapes` puts new code in the place of what a part has, only for this check. */
  | { check: "fit"; shapes?: ({ part_id: string } & PartCode)[] }
  /** Without an id it is the first run of the project, or the one that openform would set up. */
  | { check: "run"; simulation_id?: string };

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
      return { check: "shape", ...partCode(asked) };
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
      if (simulation_id === undefined) return { check: "run" };
      if (typeof simulation_id !== "string") throw new BadQuestion('"simulation_id" has to be text.');
      return { check: "run", simulation_id };
    }
    default:
      throw new BadQuestion("There is no such check. There are: wiring, shape, fit, run.");
  }
}
