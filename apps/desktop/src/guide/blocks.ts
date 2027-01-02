// What an agent may hand openform in a reply: questions for the user, a first
// design, the brief written up, a change against a clash that it was asked about, or a sketch that
// is ready to build. The text is untrusted, so everything is checked, and anything that is
// not exactly right is shown as the plain text that it is (record 0034).

import type { Dossier, DossierPlace, PinRole, Priority } from "@openform/contracts";
import { known, LIBRARY, nameFor, wrongChoice } from "@openform/library";
import { reachOfMotor } from "../cad/holding";
import { SCENES, type SceneName } from "../twin/camera";

export interface Question {
  id: string;
  ask: string;
  why?: string;
  options: string[];
  /** What the agent would pick, as places in `options`. More than one only with `multi`. */
  suggest?: number[];
  /** Any number of the options can be picked. */
  multi?: boolean;
}

export interface Questions {
  kind: "questions";
  intro?: string;
  questions: Question[];
}

export interface DesignPin {
  id: string;
  label: string;
  role: PinRole;
}

export interface DesignPart {
  id: string;
  name: string;
  count: number;
  pins: DesignPin[];
  /** The id of a part that openform knows. Its pins, figures and shape then come from the library. */
  known?: string;
  /** The figures that are chosen for it, such as a resistance. */
  chosen?: Record<string, number>;
  /** The code of its shape, in openform's form. */
  shape?: string;
  /** What the code of the shape is in. Without it, part code. */
  language?: "build123d";
  /** For a camera: the place the product is used in, which the camera sees in the simulation. */
  scene?: SceneName;
  /** Bought, not made: its shape only shows where it sits and is not printed. */
  bought?: boolean;
  /** Where its figures and size were read: a web address, or "guess: " and why. */
  source?: string;
  /** What it is printed from and how, where that is chosen: a filament's id, walls and infill from 0 to 1. */
  print?: { material?: string; walls?: number; infill?: number };
  /** Its pieces that are there already go where `at` says. */
  move?: boolean;
  /** Where each piece stands, in mm. Only as many as are given. */
  at: [number, number, number][];
}

/** `piece` counts from 1. */
export interface End {
  part: string;
  piece: number;
  pin: string;
}

/** One of the pieces of a part, counted from 1. */
export interface Which {
  part: string;
  piece: number;
}

/** What holds a piece, and how it can move on that. */
export interface DesignJoint {
  piece: Which;
  /** Something outside the product, such as the desk, or another piece. */
  on: Which | "outside";
  how: "fixed" | "turns" | "slides";
  /** Missing on the shaft of a known motor, which gives the line itself. */
  along?: "x" | "y" | "z";
  /** In the place of `along`, for a line that is not x, y or z, such as a hinge at 45 degrees. */
  axis?: [number, number, number];
  /** It moves with what holds this other piece, `ratio` times as far, as gears do. */
  follows?: Which & { ratio: number };
  /** A point of the line that it turns about, in mm. */
  at?: [number, number, number];
  /** In degrees or mm from how it is drawn. */
  lowest?: number;
  highest?: number;
}

export interface Design {
  kind: "design";
  summary: string;
  requirements: { text: string; priority: Priority }[];
  parts: DesignPart[];
  wires: { from: End; to: End }[];
  joints: DesignJoint[];
  /** What the user should look at or decide next. */
  next?: string;
}

/** Wiring for the parts that are there, as a script in SKiDL (record 0042). */
export interface Circuit {
  kind: "circuit";
  summary: string;
  code: string;
}

/** The brief written up to be read. See `Dossier`; `by` is filled in by openform. */
export interface Writeup extends Omit<Dossier, "by"> {
  kind: "brief";
  requirements: { text: string; priority: Priority }[];
}

/** A change that is to keep two pieces of a run apart, by the ids of the project's records. */
export interface Remedy {
  kind: "fix";
  pieces: [string, string];
  summary: string;
  /** Of one part that is made by code. Nothing else changes then. */
  sizes: { part: string; size: string; to: number }[];
  moves: { piece: string; to: [number, number, number] }[];
  stops: { joint: string; lowest?: number; highest?: number }[];
}

/** The sketch is written, and the user may build it. It says nothing else. */
export interface BuildAsk {
  kind: "build";
}

export type Block = Questions | Design | Circuit | Writeup | Remedy | BuildAsk;

export interface Reply {
  before: string;
  block?: Block;
  after: string;
  /** A block that could not be read: why, and what it said. */
  broken?: { why: string; text: string };
  /** A block has begun and has not ended yet. */
  unfinished?: true;
}

export const FENCE = "openform";

const ROLES: readonly string[] = ["ground", "source", "supply", "output", "input", "input_or_output", "passive"];
const PRIORITIES: readonly string[] = ["must", "should", "could"];
/** An id of a part or a pin, as it is written in the block. */
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

type Json = Record<string, unknown>;

/** What is wrong and where, in words that the agent can act on. */
class Wrong extends Error {}
const must = (ok: unknown, at: string, what: string): void => {
  if (!ok) throw new Wrong(`${at}: ${what}`);
};
const object = (value: unknown, at: string, known: string[]): Json => {
  must(value !== null && typeof value === "object" && !Array.isArray(value), at, "must be an object");
  const extra = Object.keys(value as Json).find((key) => !known.includes(key));
  must(extra === undefined, at, `has a field that openform does not know, "${extra}"`);
  return value as Json;
};
const text = (value: unknown, at: string, most: number): string => {
  must(typeof value === "string" && value.trim(), at, "must be text");
  must((value as string).length <= most, at, `at most ${most} letters`);
  return (value as string).trim();
};
const list = (value: unknown, at: string, least: number, most: number): unknown[] => {
  must(Array.isArray(value), at, "must be a list");
  const all = value as unknown[];
  must(all.length >= least && all.length <= most, at, `between ${least} and ${most} entries`);
  return all;
};
const whole = (value: unknown, at: string, least: number, most: number): number => {
  must(
    Number.isInteger(value) && (value as number) >= least && (value as number) <= most,
    at,
    `a whole number from ${least} to ${most}`,
  );
  return value as number;
};
const point = (value: unknown, at: string): [number, number, number] => {
  const three = list(value, at, 3, 3);
  must(
    three.every((v) => typeof v === "number" && Math.abs(v) <= 100_000),
    at,
    "three numbers in mm",
  );
  return three as [number, number, number];
};
/** The name, pins and chosen figures of a part that openform knows. */
function library(p: Json, here: string): Pick<DesignPart, "known" | "chosen" | "pins"> & { usual: string } {
  const entry = typeof p.known === "string" ? known(p.known) : undefined;
  if (!entry) throw new Wrong(`${here}.known: one of ${LIBRARY.map((k) => k.id).join(", ")}`);
  for (const field of ["pins", "shape"]) {
    must(p[field] === undefined, `${here}.${field}`, "leave it out, because openform has it for a known part");
  }
  const chosen = object(
    p.chosen ?? {},
    `${here}.chosen`,
    entry.choices.map((c) => c.setting),
  ) as Record<string, number>;
  must(
    Object.values(chosen).every((v) => typeof v === "number"),
    `${here}.chosen`,
    "each figure must be a number",
  );
  const wrong = wrongChoice(entry, chosen);
  must(!wrong, `${here}.chosen`, wrong ?? "");
  const pins = entry.figures.pins.map(({ id, label, role }) => ({ id, label, role }));
  return { known: entry.id, chosen, pins, usual: nameFor(entry, chosen) };
}
const id = (value: unknown, at: string): string => {
  must(typeof value === "string" && ID.test(value), at, "1 to 40 letters, digits, - or _");
  return value as string;
};
const once = (all: string[], at: string, what: string) =>
  must(new Set(all).size === all.length, at, `each ${what} only once`);

function questions(raw: Json): Questions {
  const all = list(raw.questions, "questions", 1, 7).map((entry, n): Question => {
    const at = `questions[${n}]`;
    const q = object(entry, at, ["id", "ask", "why", "options", "suggest", "multi"]);
    const options = list(q.options, `${at}.options`, 2, 6).map((o, i) => text(o, `${at}.options[${i}]`, 80));
    once(options, `${at}.options`, "choice");
    const multi = q.multi === true;
    const picks = q.suggest === undefined ? [] : multi && Array.isArray(q.suggest) ? q.suggest : [q.suggest];
    const suggest = picks.slice(0, 6).map((p) => whole(p, `${at}.suggest`, 0, options.length - 1));
    return {
      id: id(q.id, `${at}.id`),
      ask: text(q.ask, `${at}.ask`, 160),
      options,
      ...(q.why !== undefined && { why: text(q.why, `${at}.why`, 200) }),
      ...(suggest.length && { suggest }),
      ...(multi && { multi }),
    };
  });
  once(
    all.map((q) => q.id),
    "questions",
    "id",
  );
  return {
    kind: "questions",
    questions: all,
    ...(raw.intro !== undefined && { intro: text(raw.intro, "intro", 300) }),
  };
}

function joint(value: unknown, at: string, parts: DesignPart[]): DesignJoint {
  const j = object(value, at, ["piece", "on", "how", "along", "axis", "follows", "at", "lowest", "highest"]);
  const which = (value: unknown, at: string): Which => {
    const w = object(value, at, ["part", "piece"]);
    const part = parts.find((p) => p.id === w.part);
    if (!part) throw new Wrong(`${at}.part: there is no part "${w.part}"`);
    const piece = whole(w.piece ?? 1, `${at}.piece`, 1, part.count);
    // One that is listed only by name is there already, and stands where it stands.
    const listed = !part.shape && !part.known;
    must(listed || part.at[piece - 1], at, `say in the "at" of the part "${part.id}" where this piece stands`);
    return { part: part.id, piece };
  };
  const how = j.how as DesignJoint["how"];
  must(["fixed", "turns", "slides"].includes(how), `${at}.how`, "one of fixed, turns, slides");
  const piece = which(j.piece, `${at}.piece`);
  const on = j.on === "outside" ? j.on : which(j.on, `${at}.on`);
  if (on === "outside" || how === "fixed") {
    must(how === "fixed", `${at}.how`, "what something outside holds is fixed");
    // What it says about a line or a reach is left out, as nothing moves here.
    return { piece, on, how };
  }
  const holder = parts.find((p) => p.id === on.part)?.known;
  const shaft = holder !== undefined && known(holder)?.shaft !== undefined;
  must(!shaft || how === "turns", `${at}.how`, "what stands on the shaft of a motor turns");
  // On the shaft of a motor the line is the shaft, whatever else is said.
  if (!shaft) {
    if (j.axis === undefined) must(["x", "y", "z"].includes(j.along as string), `${at}.along`, "one of x, y, z");
    else {
      must(j.along === undefined, `${at}.along`, 'leave it out when "axis" is given');
      must(Math.hypot(...point(j.axis, `${at}.axis`)) > 0, `${at}.axis`, "a direction, such as [1, 1, 0]");
    }
    must((j.at !== undefined) === (how === "turns"), `${at}.at`, "a point of the line, only for what turns");
  }
  for (const field of ["lowest", "highest"]) {
    const v = j[field];
    must(
      v === undefined || (typeof v === "number" && Math.abs(v) <= 100_000),
      `${at}.${field}`,
      "a number of degrees or mm",
    );
  }
  const [lowest, highest] = [j.lowest, j.highest] as (number | undefined)[];
  must(lowest === undefined || highest === undefined || lowest < highest, `${at}.lowest`, "must be below highest");
  // An end that is left out is the motor's own, and what is on it is drawn with the motor in its middle.
  const ends = shaft ? reachOfMotor(known(holder)?.figures.actuator) : undefined;
  if (ends) {
    const far = (ends[1] - ends[0]) / 2;
    const reach = `as drawn, the motor is in its middle and reaches from ${-far} to ${far}, so`;
    must(lowest === undefined || lowest < far, `${at}.lowest`, `${reach} give less than ${far}`);
    must(highest === undefined || highest > -far, `${at}.highest`, `${reach} give more than ${-far}`);
  }
  let follows: DesignJoint["follows"];
  if (j.follows !== undefined) {
    const { ratio, ...other } = object(j.follows, `${at}.follows`, ["part", "piece", "ratio"]);
    must(typeof ratio === "number" && ratio !== 0 && Math.abs(ratio) <= 100_000, `${at}.follows.ratio`, "a number");
    follows = { ...which(other, `${at}.follows`), ratio: ratio as number };
  }
  return {
    piece,
    on,
    how,
    ...(follows && { follows }),
    ...(!shaft && j.axis !== undefined && { axis: point(j.axis, `${at}.axis`) }),
    ...(!shaft && j.axis === undefined && { along: j.along as "x" | "y" | "z" }),
    ...(!shaft && j.at !== undefined && { at: point(j.at, `${at}.at`) }),
    ...(lowest !== undefined && { lowest }),
    ...(highest !== undefined && { highest }),
  };
}

function design(raw: Json): Design {
  const parts = list(raw.parts, "parts", 1, 40).map((entry, n): DesignPart => {
    const here = `parts[${n}]`;
    const p = object(entry, here, [
      "id",
      "name",
      "count",
      "known",
      "chosen",
      "pins",
      "shape",
      "language",
      "bought",
      "source",
      "scene",
      "print",
      "move",
      "at",
    ]);
    must(p.move === undefined || typeof p.move === "boolean", `${here}.move`, "true or false");
    must(p.bought === undefined || typeof p.bought === "boolean", `${here}.bought`, "true or false");
    must(
      p.source === undefined || (typeof p.source === "string" && /^(https?:\/\/\S+|guess: .+)$/.test(p.source)),
      `${here}.source`,
      'a web address, or "guess: " and why',
    );
    must(p.chosen === undefined || p.known !== undefined, `${here}.chosen`, "only for a known part");
    must(
      p.language === undefined || p.language === "part code" || p.language === "build123d",
      `${here}.language`,
      '"part code" or "build123d"',
    );
    must(
      p.scene === undefined || SCENES.includes(p.scene as SceneName),
      `${here}.scene`,
      `one of ${SCENES.join(", ")}`,
    );
    const from = p.known === undefined ? undefined : library(p, here);
    const print = p.print === undefined ? undefined : object(p.print, `${here}.print`, ["material", "walls", "infill"]);
    must(
      print?.infill === undefined || (typeof print.infill === "number" && print.infill >= 0 && print.infill <= 1),
      `${here}.print.infill`,
      "from 0 to 1",
    );
    const count = p.count === undefined ? 1 : whole(p.count, `${here}.count`, 1, 64);
    const pins = list(p.pins ?? [], `${here}.pins`, 0, 64).map((each, i): DesignPin => {
      const at = `${here}.pins[${i}]`;
      const pin = object(each, at, ["id", "label", "role"]);
      must(ROLES.includes(pin.role as string), `${at}.role`, `one of ${ROLES.join(", ")}`);
      return { id: id(pin.id, `${at}.id`), label: text(pin.label, `${at}.label`, 20), role: pin.role as PinRole };
    });
    once(
      pins.map((pin) => pin.id),
      `${here}.pins`,
      "id",
    );
    const places = list(p.at ?? [], `${here}.at`, 0, count).map((each, i) => point(each, `${here}.at[${i}]`));
    return {
      id: id(p.id, `${here}.id`),
      name: text(p.name ?? from?.usual, `${here}.name`, 60),
      count,
      pins: from?.pins ?? pins,
      ...(from && { known: from.known, chosen: from.chosen }),
      at: places,
      ...(p.move === true && { move: true }),
      ...(p.scene !== undefined && { scene: p.scene as SceneName }),
      ...(p.shape !== undefined && { shape: text(p.shape, `${here}.shape`, 20_000) }),
      ...(p.language === "build123d" && !from && { language: "build123d" as const }),
      // A known part is bought already, and openform knows what that means for it.
      ...(p.bought === true && !from && { bought: true }),
      ...(typeof p.source === "string" && !from && { source: p.source }),
      ...(print &&
        !from && {
          print: {
            ...(print.material !== undefined && { material: text(print.material, `${here}.print.material`, 60) }),
            ...(print.walls !== undefined && { walls: whole(print.walls, `${here}.print.walls`, 1, 20) }),
            ...(print.infill !== undefined && { infill: print.infill as number }),
          },
        }),
    };
  });
  once(
    parts.map((p) => p.id),
    "parts",
    "id",
  );
  once(
    parts.map((p) => p.name.toLowerCase()),
    "parts",
    "name",
  );
  const end = (value: unknown, at: string): End => {
    const e = object(value, at, ["part", "piece", "pin"]);
    const part = parts.find((p) => p.id === e.part);
    must(part, `${at}.part`, `there is no part "${e.part}"`);
    must(
      part?.pins.some((pin) => pin.id === e.pin),
      `${at}.pin`,
      `the part "${e.part}" has no pin "${e.pin}"`,
    );
    const piece = whole(e.piece ?? 1, `${at}.piece`, 1, part?.count ?? 1);
    return { part: e.part as string, pin: e.pin as string, piece };
  };
  const wires = list(raw.wires ?? [], "wires", 0, 200).map((entry, n) => {
    const w = object(entry, `wires[${n}]`, ["from", "to"]);
    const from = end(w.from, `wires[${n}].from`);
    const to = end(w.to, `wires[${n}].to`);
    must(
      from.part !== to.part || from.piece !== to.piece || from.pin !== to.pin,
      `wires[${n}]`,
      "a wire joins two different pins",
    );
    return { from, to };
  });
  const joints = list(raw.joints ?? [], "joints", 0, 100).map((entry, n) => joint(entry, `joints[${n}]`, parts));
  const key = ({ part, piece }: Which) => `${part} ${piece}`;
  once(
    joints.map((j) => key(j.piece)),
    "joints",
    "piece",
  );
  const under = new Map(joints.flatMap((j) => (j.on === "outside" ? [] : [[key(j.piece), key(j.on)]])));
  for (const [n, { piece }] of joints.entries()) {
    let at: string | undefined = key(piece);
    for (let step = 0; at !== undefined && step <= joints.length; step++) at = under.get(at);
    must(at === undefined, `joints[${n}]`, "the pieces hold each other in a circle, so nothing holds them all");
  }
  const requirements = list(raw.requirements ?? [], "requirements", 0, 20).map((entry, n) => {
    const at = `requirements[${n}]`;
    const r = object(entry, at, ["text", "priority"]);
    must(PRIORITIES.includes(r.priority as string), `${at}.priority`, `one of ${PRIORITIES.join(", ")}`);
    return { text: text(r.text, `${at}.text`, 200), priority: r.priority as Priority };
  });
  return {
    kind: "design",
    summary: text(raw.summary, "summary", 800),
    requirements,
    parts,
    wires,
    joints,
    ...(raw.next !== undefined && { next: text(raw.next, "next", 200) }),
  };
}

/** A short list of short lines, or nothing. */
const lines = (value: unknown, at: string, most: number, long: number) =>
  list(value ?? [], at, 0, most).map((each, i) => text(each, `${at}[${i}]`, long));
const optional = (value: unknown, at: string, long: number) =>
  value === undefined || value === "" ? "" : text(value, at, long);

/** How long one sketch may be, and how many a brief may have. */
export const MOST_SKETCH = 12_000;
export const MOST_CONCEPTS = 3;

/** A drawing that is one SVG and small enough to keep. It is only ever shown as a picture. */
const drawing = (value: unknown, at: string): string => {
  const svg = optional(value, at, MOST_SKETCH);
  must(!svg || (/^<svg[\s>]/.test(svg) && svg.endsWith("</svg>")), at, "one <svg> element and nothing else");
  must(!svg || /\sviewBox\s*=/.test(svg), at, "needs a viewBox");
  // A picture without this is not drawn at all.
  return svg && !/\sxmlns\s*=/.test(svg) ? svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"') : svg;
};
const PLACES: DossierPlace[] = ["buy", "circuit", "code"];

function writeup(raw: Json): Writeup {
  const concepts = list(raw.concepts ?? [], "concepts", 0, MOST_CONCEPTS).map((entry, n) => {
    const at = `concepts[${n}]`;
    const c = object(entry, at, ["name", "idea", "sketch"]);
    return {
      name: text(c.name, `${at}.name`, 40),
      idea: text(c.idea, `${at}.idea`, 140),
      sketch: drawing(c.sketch, `${at}.sketch`),
    };
  });
  const areas = list(raw.areas ?? [], "areas", 0, 8).map((entry, n) => {
    const at = `areas[${n}]`;
    const a = object(entry, at, ["name", "what", "parts", "open"]);
    return {
      name: text(a.name, `${at}.name`, 40),
      what: text(a.what, `${at}.what`, 140),
      parts: lines(a.parts, `${at}.parts`, 40, 60),
      open: optional(a.open, `${at}.open`, 140),
    };
  });
  const links = list(raw.links ?? [], "links", 0, 28).map((entry, n) => {
    const at = `links[${n}]`;
    const l = object(entry, at, ["of", "parts", "also"]);
    const parts = lines(l.parts, `${at}.parts`, 8, 60);
    const also = list(l.also ?? [], `${at}.also`, 0, PLACES.length).map((place, i) => {
      must(PLACES.includes(place as DossierPlace), `${at}.also[${i}]`, `one of ${PLACES.join(", ")}`);
      return place as DossierPlace;
    });
    // An empty list is left out, as it is in the saved file.
    return { of: text(l.of, `${at}.of`, 200), ...(parts.length && { parts }), ...(also.length && { also }) };
  });
  return {
    ...(links.length && { links }),
    kind: "brief",
    tagline: text(raw.tagline, "tagline", 80),
    summary: text(raw.summary, "summary", 400),
    concepts,
    areas,
    constraints: lines(raw.constraints, "constraints", 8, 100),
    assumptions: lines(raw.assumptions, "assumptions", 8, 160),
    questions: lines(raw.questions, "questions", 8, 160),
    requirements: list(raw.requirements ?? [], "requirements", 0, 20).map((entry, n) => {
      const at = `requirements[${n}]`;
      const r = object(entry, at, ["text", "priority"]);
      must(PRIORITIES.includes(r.priority as string), `${at}.priority`, `one of ${PRIORITIES.join(", ")}`);
      return { text: text(r.text, `${at}.text`, 200), priority: r.priority as Priority };
    }),
  };
}

/** An id of a record in the project. */
const recordId = (value: unknown, at: string): string => {
  must(typeof value === "string" && /^[a-z0-9_][a-z0-9_-]{0,63}$/i.test(value), at, "must be an id of the project");
  return value as string;
};
const number = (value: unknown, at: string): number => {
  must(typeof value === "number" && Math.abs(value) <= 100_000, at, "must be a number");
  return value as number;
};

function remedy(raw: Json): Remedy {
  const [a, b] = list(raw.pieces, "pieces", 2, 2).map((p, n) => recordId(p, `pieces[${n}]`)) as [string, string];
  must(a !== b, "pieces", "two different pieces");
  const sizes = list(raw.sizes ?? [], "sizes", 0, 20).map((entry, n) => {
    const at = `sizes[${n}]`;
    const s = object(entry, at, ["part", "size", "to"]);
    return {
      part: recordId(s.part, `${at}.part`),
      size: text(s.size, `${at}.size`, 64),
      to: number(s.to, `${at}.to`),
    };
  });
  must(new Set(sizes.map((s) => s.part)).size <= 1, "sizes", "sizes of one part only");
  once(
    sizes.map((s) => s.size),
    "sizes",
    "size",
  );
  const moves = list(raw.moves ?? [], "moves", 0, 20).map((entry, n) => {
    const at = `moves[${n}]`;
    const m = object(entry, at, ["piece", "to"]);
    return { piece: recordId(m.piece, `${at}.piece`), to: point(m.to, `${at}.to`) };
  });
  once(
    moves.map((m) => m.piece),
    "moves",
    "piece",
  );
  const stops = list(raw.stops ?? [], "stops", 0, 20).map((entry, n) => {
    const at = `stops[${n}]`;
    const s = object(entry, at, ["joint", "lowest", "highest"]);
    must(s.lowest !== undefined || s.highest !== undefined, at, "give lowest, highest or both");
    return {
      joint: recordId(s.joint, `${at}.joint`),
      ...(s.lowest !== undefined && { lowest: number(s.lowest, `${at}.lowest`) }),
      ...(s.highest !== undefined && { highest: number(s.highest, `${at}.highest`) }),
    };
  });
  once(
    stops.map((s) => s.joint),
    "stops",
    "joint",
  );
  must(sizes.length + moves.length + stops.length, "the block", "give sizes, moves or stops");
  must(!sizes.length || !(moves.length + stops.length), "the block", "give sizes, or moves and stops, not both");
  return { kind: "fix", pieces: [a, b], summary: text(raw.summary, "summary", 400), sizes, moves, stops };
}

/** A model that closes one bracket too many meant what stands before it. */
function parsed(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch (error) {
    // Each engine words its errors in its own way, so take the extra closers off one by one.
    let rest = source.trimEnd();
    while (/[\]},;]$/.test(rest)) {
      rest = rest.slice(0, -1).trimEnd();
      try {
        return JSON.parse(rest);
      } catch {}
    }
    throw error;
  }
}

export function read(source: string): Block | { wrong: string } {
  try {
    const raw = parsed(source);
    const kind = (raw as Json | null)?.kind;
    if (kind === "questions") return questions(object(raw, "the block", ["kind", "intro", "questions"]));
    if (kind === "design") {
      return design(object(raw, "the block", ["kind", "summary", "requirements", "parts", "wires", "joints", "next"]));
    }
    if (kind === "circuit") {
      const { summary, code } = object(raw, "the block", ["kind", "summary", "code"]);
      return { kind, summary: text(summary, "summary", 800), code: text(code, "code", 50_000) };
    }
    if (kind === "brief") {
      const fields = ["kind", "tagline", "summary", "concepts", "areas"];
      return writeup(
        object(raw, "the block", [...fields, "constraints", "assumptions", "questions", "requirements", "links"]),
      );
    }
    if (kind === "fix")
      return remedy(object(raw, "the block", ["kind", "pieces", "summary", "sizes", "moves", "stops"]));
    if (kind === "build") {
      object(raw, "the block", ["kind"]);
      return { kind: "build" };
    }
    return { wrong: 'the block: "kind" must be "questions", "design", "circuit", "brief", "fix" or "build"' };
  } catch (error) {
    if (error instanceof Wrong) return { wrong: error.message };
    if (error instanceof SyntaxError) return { wrong: `the block is not valid JSON (${error.message})` };
    throw error;
  }
}

const OPENS = new RegExp(`(^|\\n)\`\`\`${FENCE}[ \\t]*\\r?\\n`);
const CLOSES = /\n```[ \t]*(?=\r?\n|$)/;

/** The first block of a reply, with the words around it. */
export function readReply(reply: string): Reply {
  const open = OPENS.exec(reply);
  if (!open) return { before: reply, after: "" };
  const before = reply.slice(0, open.index).trim();
  const rest = reply.slice(open.index + open[0].length);
  const close = CLOSES.exec(rest);
  if (!close) return { before, after: "", unfinished: true };
  const block = read(rest.slice(0, close.index));
  const after = rest.slice(close.index + close[0].length).trim();
  if ("wrong" in block) return { before, after, broken: { why: block.wrong, text: rest.slice(0, close.index) } };
  return { before, block, after };
}

/** The whole reply, a part for each block in it. Only the last part has words after it. */
export function readParts(reply: string): Reply[] {
  const parts: Reply[] = [];
  // A model now and then leaves the backticks off the line that opens a block.
  let rest = reply.replace(/(^|\n)openform[ \t]*\r?\n(?=\{\s*"kind")/g, `$1\`\`\`openform\n`);
  do {
    const part = readReply(rest);
    rest = part.after;
    parts.push({ ...part, after: "" });
  } while (OPENS.test(rest));
  const last = parts.at(-1);
  if (last) last.after = rest;
  return parts;
}

/**
 * The same reply with every text that goes on screen, or into a record, passed
 * through `safe`. Code and drawings are left as they are: code is only run, in a box
 * of its own, and a drawing is only shown as a picture.
 */
export function shownReply(reply: Reply, safe: (text: string) => string): Reply {
  const walk = (value: unknown, key: string): unknown => {
    if (typeof value === "string") return ["shape", "code", "sketch"].includes(key) ? value : safe(value);
    if (Array.isArray(value)) return value.map((each) => walk(each, key));
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, walk(each, name)]));
  };
  return walk(reply, "") as Reply;
}
