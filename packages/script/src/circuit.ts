// Runs SKiDL scripts, which say what is joined in a circuit.
import type { PinRole } from "@openform/contracts";
import { Box, isObject, type Loaded, plain, type ScriptOptions, ScriptProblem, taken, tooMuch } from "./box.ts";

/** A piece of the project as a script finds it, with `Part("project", name)`. */
export interface GivenPiece {
  id: string;
  name: string;
  pins: { id: string; label: string }[];
}

/** A part that the script describes itself. */
export interface NewPart {
  name: string;
  /** Such as "R1". */
  ref: string;
  /** Whether the script chose `ref`. If not, SKiDL counted. */
  named: boolean;
  /** Such as "220", or nothing. */
  value: string;
  pins: { num: string; label: string; role: PinRole }[];
}

/** What a script joins. The places are checked, and the words are the script's. */
export interface Circuit {
  /** Each pin as its place among the pieces that were given, followed by `parts`, and its place in that one's pins. */
  nets: { name: string; pins: [piece: number, pin: number][] }[];
  parts: NewPart[];
  /** The places of the given pieces that the script speaks of. */
  used: number[];
  notes: string[];
}

const FAULT = "Python stopped while it ran the script of this circuit. Try it with fewer parts at a time.";
const ROLES: readonly string[] = [
  "ground",
  "source",
  "supply",
  "output",
  "input",
  "input_or_output",
  "passive",
] satisfies PinRole[];

/** Its box takes about 110 MB, measured in Chromium. */
export class CircuitBox extends Box {
  constructor(load: () => Promise<Loaded>, options?: ScriptOptions) {
    super({ what: "circuit", fault: FAULT }, load, options);
  }

  async run(
    { code, pieces }: { code: string; pieces: GivenPiece[] },
    ...rest: [seconds?: number, stop?: AbortSignal, slow?: string, owner?: object]
  ): Promise<Circuit> {
    return readCircuit(await this.ask({ code, given: pieces }, ...rest), pieces);
  }
}

/** More than any board that a person wires by hand, and little enough that the window never waits for it. */
const MOST = { parts: 500, pins: 5_000, nets: 5_000, joins: 20_000 };

const isPlace = (n: unknown, among: number): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) < among;

/** The script can write all of the answer, so every place in it is looked up, and every text is made short and plain. */
export function readCircuit(answer: string, pieces: GivenPiece[]): Circuit {
  const given = taken(answer, "circuit");
  const crashed = () => new ScriptProblem("crashed", FAULT);
  const list = (value: unknown): unknown[] => {
    if (!Array.isArray(value)) throw crashed();
    return value;
  };
  const text = (value: unknown, most: number) => {
    if (typeof value !== "string") throw crashed();
    return plain(value, most);
  };
  const left = { ...MOST };
  /** A list that there can be only so much of in the whole answer. */
  const some = (value: unknown, of: keyof typeof MOST) => {
    const all = list(value);
    left[of] -= all.length;
    if (left[of] < 0) throw tooMuch("circuit");
    return all;
  };
  const parts = some(given?.parts, "parts").map((part): NewPart => {
    if (!isObject(part)) throw crashed();
    const pins = some(part.pins, "pins").map((pin) => {
      if (!isObject(pin) || !ROLES.includes(pin.role as string)) throw crashed();
      return { num: text(pin.num, 40), label: text(pin.label, 40), role: pin.role as PinRole };
    });
    return {
      name: text(part.name, 60),
      ref: text(part.ref, 60),
      named: part.named === true,
      value: text(part.value, 40),
      pins,
    };
  });
  const all = [...pieces, ...parts];
  const nets = some(given?.nets, "nets").map((net) => {
    if (!isObject(net)) throw crashed();
    const pins = some(net.pins, "joins").map((at): [number, number] => {
      const [piece, pin] = list(at);
      if (!isPlace(piece, all.length) || !isPlace(pin, all[piece]?.pins.length ?? 0)) throw crashed();
      return [piece, pin];
    });
    return { name: text(net.name, 60), pins };
  });
  return {
    nets,
    parts,
    used: [...new Set(list(given?.used))].filter((n): n is number => isPlace(n, pieces.length)),
    notes: list(given?.notes)
      .slice(0, 20)
      .map((note) => text(note, 300)),
  };
}
