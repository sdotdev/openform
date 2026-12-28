// Runs build123d scripts, which leave the bodies of a part.
import { Box, isObject, type Loaded, type ScriptOptions, ScriptProblem, taken } from "./box.ts";

/** What a script left. All of it comes from the script, so whoever uses it checks it. */
export interface Scripted {
  sizes: unknown;
  shapes: { brep: string; name: string; colour?: string }[];
}

const FAULT =
  "Python stopped while it ran the script of this part. Try simpler shapes, or build the part up one step at a time.";
/** In letters. A body of 1000 faces takes about 2 million. */
const MOST_ANSWER = 50_000_000;

/** Its box takes about 500 MB. */
export class ScriptBox extends Box {
  constructor(load: () => Promise<Loaded>, options?: ScriptOptions) {
    super({ what: "part", fault: FAULT }, load, options);
  }

  async run(
    { code, sizes = {} }: { code: string; sizes?: Record<string, number> },
    ...rest: [seconds?: number, stop?: AbortSignal, slow?: string, owner?: object]
  ): Promise<Scripted> {
    return read(await this.ask({ code, given: sizes }, ...rest));
  }
}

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
 * lengths are in that line. The script can write all of it, so only a short text is ever taken apart.
 */
export function read(answer: string): Scripted {
  const end = answer.indexOf("\n");
  // Too long a line is refused by its length, and too long an answer in the same words.
  const line = answer.length > MOST_ANSWER ? answer : answer.slice(0, end < 0 ? answer.length : end);
  const given = taken(line, "part");
  const bodies = Array.isArray(given?.bodies) ? given.bodies : undefined;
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
  return { sizes: sizesOf(given?.sizes), shapes };
}
