// Looks for the smallest change to the project that keeps two pieces apart, and tries each one in a whole new run.
import type { Evidence, InstanceId, Joint, JointId, Part, PartId, Project, ProjectRecord } from "@openform/contracts";
import { type Clash, carriedBy, clashes, inMm, inUnit, jointOf, pieceName, samePieces } from "./clash.ts";
import { body, type Closeness, measure, type Outline, outline, type Remembered, type Solid } from "./contact.ts";
import { Mechanism } from "./motion.ts";
import type { Problem } from "./problems.ts";
import { add, type Pose, scale, type Vector } from "./space.ts";
import { type Setup, Twin } from "./twin.ts";

/** What a run with a change found. */
export interface Tried {
  seconds: number;
  /** All that is still there or new, the first to touch first. */
  clashes: Clash[];
  /** Problems that the run without the change did not have. */
  new_problems: Problem[];
  /** Pieces for which nobody may say that they touch nothing, as in a frame. */
  contact_unsure: InstanceId[];
}

export interface Fix {
  kind: "move_piece" | "stop_joint" | "resize_part";
  /** What it does, such as "Move Lid 12.5 mm in the +y direction." */
  text: string;
  /** What to look at for each thing it changes, in words. */
  changes: { what: string; before: string; after: string }[];
  /** The whole records to write, all in one change. None for another size, because that takes a new shape as well. */
  records: ProjectRecord[];
  /** Whether the two pieces stay apart, and the run found nothing new. Only then is it a fix. */
  works: boolean;
  /** Why it is not enough by itself. Always there when it does not work. */
  why_not?: string;
  /** What nobody checked, and what is left for a person to do. Show it before the yes. */
  look_at: string[];
  tried: Tried;
}

export interface Fixes {
  /** Those that work come first, and of these the smallest change. */
  fixes: Fix[];
  /** Why there is no fix that works, in plain words. */
  none?: string;
}

/** A part as it would be with one of its sizes changed. Whoever can make its shape gives it. */
export interface Resized {
  /** Its record, with the weight figures of the new shape. */
  part: Part;
  solids: Solid[];
  closeness?: Closeness;
  /** The size in words, such as "Height above the base". */
  size: string;
  /** With their unit, such as "60 mm". */
  before: string;
  after: string;
}

/** What the geometry says of another size, before a run is spent on it. */
export interface Fit {
  /** The two stay far enough apart wherever they were in the run. */
  enough: boolean;
  /** The part would sit further in another piece than it does now. Only looked at when the size is enough. */
  inside: boolean;
}

/** The room to leave between the two, in mm. It is openform's own figure, for what a home 3D printer is off. */
export const ROOM = 1;
/** Moves are a whole number of these, in mm, so that a person can use the figure. */
const NICE_MM = 0.5;
/** The same for a joint, in degrees or mm. */
const NICE_STOP = 0.5;
/** A piece that has to go further than this, in mm, is in the wrong place altogether. */
export const FURTHEST = 500;
/** How many moves are tried in a run of their own. Each takes as long as the run that found the clash. */
const TRIES = 3;
const TICK = 0.001;
/** The two pieces are looked at this often on the way, in degrees or mm of a joint. The new run looks everywhere. */
const BETWEEN = 0.25;
/** Pieces that touch by design may end up this much further into each other after a move, in mm. */
export const PRESSED = 0.1;
/** Distances are a hair off, so a gap this much smaller than the room is the same, in mm. */
export const NOISE = 1e-3;

const WAYS: { way: Vector; axis: "x" | "y" | "z" }[] = (["x", "y", "z"] as const).flatMap((axis, n) =>
  [1, -1].map((sign) => ({ way: [0, 1, 2].map((m) => (m === n ? sign : 0)) as Vector, axis })),
);

/** Where two pieces were at one moment of a run. */
interface Moment {
  a: Pose;
  b: Pose;
  /** Where each joint was. */
  positions: Map<JointId, number>;
}

/** What every change to one clash is held against: the run as it is, and where the two pieces were in it. */
export interface Search {
  setup: Setup;
  pieces: readonly [InstanceId, InstanceId];
  before: ReturnType<typeof found>;
  /** Nothing when the two do not touch. */
  clash: Clash | undefined;
  moments: Moment[];
  /** Every position that each joint had. */
  reached: Map<JointId, Set<number>>;
}

export const partOf = (project: Project, id: InstanceId) => project.instances.find((i) => i.id === id)?.part_id ?? "";
export const outlineOf = (part: PartId, solids: Solid[] = []) => outline(solids.map((solid) => body(solid, part)));
/** Where a part's surface lies outside its solids, the room has to be that much more. */
export const roomFor = ({ project, closeness = {} }: Setup, pieces: readonly InstanceId[]) =>
  pieces.reduce((room, id) => room + (closeness[partOf(project, id)]?.mesh_mm ?? 0), ROOM);

function closing<T>(twin: Twin, use: (twin: Twin) => T): T {
  try {
    return use(twin);
  } finally {
    twin.close();
  }
}

/** Runs the whole run once. Call `loadContact` before. */
export function search(setup: Setup, pieces: readonly [InstanceId, InstanceId]): Search {
  const { simulation } = setup;
  const first = new Twin(setup);
  const seen = simulation.contact === "is_reported" ? path(setup, first, pieces) : undefined;
  const before = found(setup, first);
  const clash = before.clashes.find((c) => samePieces(c.pieces, pieces));
  first.close();
  // Pieces that block each other never get to where the fix has to work.
  const free: Setup = { ...setup, simulation: { ...simulation, contact: "is_reported" } };
  const { moments, reached } = !clash
    ? { moments: [], reached: new Map() }
    : (seen ?? closing(new Twin(free), (twin) => path(free, twin, pieces)));
  return { setup, pieces, before, clash, moments, reached };
}

/** Tries a change in a run of its own. */
export function judge(
  { setup, pieces, before }: Search,
  fix: Omit<Fix, "works" | "why_not" | "tried">,
  changed: Setup,
): Fix {
  const after = closing(new Twin(changed), (twin) => found(changed, twin));
  const old = new Set(before.problems.map(problemKey));
  const tried = {
    seconds: setup.simulation.seconds,
    clashes: after.clashes,
    new_problems: after.problems.filter((p) => !old.has(problemKey(p))),
    contact_unsure: after.unsure,
  };
  const still = tried.clashes.find((c) => samePieces(c.pieces, pieces));
  const others = tried.clashes.find((c) => !before.clashes.some((b) => samePieces(b.pieces, c.pieces)));
  const why = still?.text ?? others?.text ?? tried.new_problems[0]?.text;
  return { ...fix, works: why === undefined, ...(why !== undefined && { why_not: why }), tried };
}

/**
 * Changes that keep the two pieces of a clash apart. It runs the whole run
 * again for each, so it takes some seconds and belongs in a worker. It changes
 * nothing, and gives the records to write. `tell` hears what it does before
 * each run, in words.
 */
export function findFixes(from: Search, today: string, tell: (text: string) => void = () => {}): Fixes {
  const { setup, pieces, clash, moments } = from;
  const { project, shapes = {} } = setup;
  const names = pieces.map((id) => pieceName(project, id));
  if (!clash)
    return { fixes: [], none: `${names.join(" and ")} do not touch in this run, so there is nothing to fix.` };

  const shape = (id: InstanceId) => outlineOf(partOf(project, id), shapes[partOf(project, id)]);
  const outlines = pieces.map(shape) as [Outline, Outline];
  const room = roomFor(setup, pieces);
  const rough = clash.unsure ? [clash.unsure] : [];

  const fixes: Fix[] = [];
  const tryOut = (fix: Omit<Fix, "works" | "why_not" | "tried">): Fix => {
    tell(`Trying in a run: ${fix.text}`);
    return judge(from, fix, { ...setup, project: withRecords(project, fix.records) });
  };

  const moves: { id: InstanceId; way: Vector; axis: "x" | "y" | "z"; by: number }[] = [];
  for (const which of [0, 1] as const) {
    const id = pieces[which];
    if (!standsStill(project, id)) continue;
    for (const { way, axis } of WAYS) {
      // One that goes further than the last that would be tried is not worth more time.
      const by = clearedBy(outlines, moments, which, way, room, moves[TRIES - 1]?.by ?? FURTHEST);
      if (by === undefined || endsInside(setup, shape, id, scale(way, by))) continue;
      moves.push({ id, way, axis, by });
      moves.sort((m, n) => m.by - n.by);
      moves.splice(TRIES);
    }
  }
  for (const { id, way, axis, by } of moves) {
    const fix = tryOut({ ...moved(project, id, way, axis, by), look_at: [...lookAtMove(project, id), ...rough] });
    if (!fix.works) continue;
    fixes.push(fix);
    break;
  }

  const stop = clash.joint && stopped(project, clash.joint, moments, outlines, room, today);
  if (stop) fixes.push(tryOut({ ...stop, look_at: [...stop.look_at, ...rough] }));

  fixes.sort((a, b) => Number(b.works) - Number(a.works));
  if (fixes.some((f) => f.works)) return { fixes };
  const why =
    moves.length === 0
      ? `Neither ${names.join(" nor ")} can simply be moved out of the way`
      : `Moving ${pieceName(project, moves[0]?.id ?? "")} out of the way leads to another problem`;
  return {
    fixes,
    none: `openform found no change that fixes this by itself. ${why}. Change the size of one of them, or how far the sketch turns the joint.`,
  };
}

/** The setup with the part as it would be. */
export const withSize = (setup: Setup, { part, solids, closeness }: Resized): Setup => {
  const { [part.id]: _, ...close } = setup.closeness ?? {};
  // Weights that somebody worked out for the old shape are not those of the new one.
  const { [part.id]: _old, ...weights } = setup.weights ?? {};
  return {
    ...setup,
    ...(setup.weights && { weights }),
    project: { ...setup.project, parts: setup.project.parts.map((p) => (p.id === part.id ? part : p)) },
    shapes: { ...setup.shapes, [part.id]: solids },
    closeness: closeness ? { ...close, [part.id]: closeness } : close,
  };
};

/** Looks at another size without a run, which is quick. Only `trySize` says whether it is a fix. */
export function lookAtSize(from: Search, resized: Resized): Fit {
  const { setup, pieces, moments } = from;
  const now = withSize(setup, resized);
  const [a, b] = pieces.map((id) => partOf(now.project, id)).map((part) => outlineOf(part, now.shapes?.[part])) as [
    Outline,
    Outline,
  ];
  const room = roomFor(now, pieces);
  const last: Remembered = { sides: new Map() };
  const enough = moments.every((moment) => {
    const quick = measure(a, moment.a, b, moment.b, last);
    if (quick.distance > 0 && quick.free >= room) return true;
    return measure(a, moment.a, b, moment.b, last, true).distance >= room - NOISE;
  });
  return { enough, inside: enough && growsInto(from, now, resized.part.id) };
}

/**
 * Whether a part with another shape sits further in a piece than before. A run
 * does not look at pieces that are joined, so those are looked at in every
 * position that their joint had in it. All others are looked at as they start.
 */
export function growsInto({ setup, reached }: Search, now: Setup, part: PartId): boolean {
  const { instances, joints } = setup.project;
  const mechanism = new Mechanism(setup.project, setup.simulation.start, new Set());
  const outlines = (from: Setup) =>
    new Map(instances.map((i) => [i.id, outlineOf(i.part_id, from.shapes?.[i.part_id])]));
  const [old, made] = [outlines(setup), outlines(now)];
  const deeper = (a: InstanceId, b: InstanceId) => {
    const at = [mechanism.pose(a), mechanism.pose(b)] as const;
    const gap = (from: Map<InstanceId, Outline>, exact: boolean) => {
      const [one, two] = [from.get(a), from.get(b)];
      if (!at[0] || !at[1] || !one?.bodies.length || !two?.bodies.length) return undefined;
      return measure(one, at[0], two, at[1], undefined, exact).distance;
    };
    // The quick look is enough where they are apart.
    if ((gap(made, false) ?? 1) > 0) return false;
    const after = gap(made, true) ?? 0;
    return after < -PRESSED && after < (gap(old, true) ?? 0) - PRESSED;
  };
  return instances.some(
    (mine, n) =>
      mine.part_id === part &&
      instances.some((other, m) => {
        // Two of the same part are looked at once.
        if (n === m || (other.part_id === part && m < n)) return false;
        const joint = joints.find(
          ({ parent, child }) =>
            (parent === mine.id && child === other.id) || (parent === other.id && child === mine.id),
        );
        const places = joint && reached.get(joint.id);
        if (!places) return deeper(mine.id, other.id);
        const start = mechanism.position(joint.id);
        const found = [...places].some((position) => {
          mechanism.move(joint.id, position);
          return deeper(mine.id, other.id);
        });
        mechanism.move(joint.id, start);
        return found;
      }),
  );
}

/** Tries another size in a whole run. */
export function trySize(from: Search, resized: Resized): Fix {
  const { part, size, before, after } = resized;
  const { unsure } = from.clash ?? {};
  return judge(
    from,
    {
      kind: "resize_part",
      text: sizeText(resized),
      changes: [{ what: `${size} of ${part.name}`, before, after }],
      records: [],
      look_at: [...aboutShape(from.setup.project, part), ...(unsure ? [unsure] : [])],
    },
    withSize(from.setup, resized),
  );
}

/** What nobody checks of another shape. */
export function aboutShape(project: Project, part: Part): string[] {
  const pieces = project.instances.filter((i) => i.part_id === part.id);
  const moves = pieces.some(({ id, held }) => !held && !standsStill(project, id));
  return [
    `${part.name} gets another shape. openform looked at how it moves and at whether it goes into another part, and not at how it looks or how it is held.`,
    ...(moves ? [`${part.name} moves when the product is used, so check that it still reaches what it has to.`] : []),
    ...(pieces.length > 1 ? [`All ${pieces.length} pieces of ${part.name} change.`] : []),
  ];
}

export const sizeText = ({ part, size, before, after }: Pick<Resized, "part" | "size" | "before" | "after">) =>
  `Change "${size}" of ${part.name} from ${before} to ${after}.`;

/** The same problem with other figures is not a new one. A motor that stops for another reason is. */
export const problemKey = ({ kind, pins, text }: Problem) =>
  `${kind}|${pins.map((p) => `${p.instance_id}/${p.pin_id}`).join()}|${text.replace(/[\d.]+/g, "")}`;

/** What a run found, once it is at its end. */
function found(setup: Setup, twin: Twin) {
  twin.runTo(setup.simulation.seconds);
  const frame = twin.frame();
  return { clashes: clashes(setup.project, frame), problems: frame.problems, unsure: frame.contact_unsure };
}

/** Runs a twin to its end, and gives every place where the two pieces stood to each other, and every position of each joint. */
function path({ project, simulation }: Setup, twin: Twin, [a, b]: readonly [InstanceId, InstanceId]) {
  const mechanism = new Mechanism(project, simulation.start, new Set());
  const joints = [...mechanism.joints].map(({ id }) => id);
  const moments = new Map<string, Moment>();
  const reached = new Map(joints.map((id) => [id, new Set<number>()]));
  const note = () => {
    for (const id of joints) reached.get(id)?.add(Number(mechanism.position(id).toFixed(4)));
    const [one, two] = [mechanism.pose(a), mechanism.pose(b)];
    if (!one || !two) return;
    const key = [...one.at, ...one.turn, ...two.at, ...two.turn].map((n) => n.toFixed(4)).join();
    if (moments.has(key)) return;
    moments.set(key, { a: one, b: two, positions: new Map(joints.map((id) => [id, mechanism.position(id)])) });
  };
  note();
  for (let tick = 1; twin.seconds < simulation.seconds; tick++) {
    twin.runTo(Math.min(tick * TICK, simulation.seconds));
    const from = joints.map((id) => mechanism.position(id));
    const to = joints.map((id) => twin.position(id));
    // A hand moves a joint all at once, and what lies between counts too.
    const furthest = Math.max(0, ...to.map((position, n) => Math.abs(position - (from[n] as number))));
    const steps = Math.ceil(furthest / BETWEEN);
    for (let step = 1; step <= steps; step++) {
      for (const [n, id] of joints.entries()) {
        const [start, end] = [from[n] as number, to[n] as number];
        mechanism.move(id, step === steps ? end : start + ((end - start) * step) / steps);
      }
      note();
    }
  }
  return { moments: [...moments.values()], reached };
}

/** Nothing moves it, so it can be put somewhere else without changing how the product moves. */
export function standsStill({ instances, joints }: Project, id: InstanceId): boolean {
  if (instances.find((i) => i.id === id)?.held) return false;
  for (let at = joints.find((j) => j.child === id); at; at = joints.find((j) => j.child === at?.parent)) {
    if (at.moves.motion !== "fixed") return false;
  }
  return true;
}

/** How far one of the two must go this way before there is enough room at every moment, or nothing when it is too far. */
function clearedBy(
  [a, b]: [Outline, Outline],
  moments: Moment[],
  which: 0 | 1,
  way: Vector,
  room: number,
  furthest: number,
): number | undefined {
  if (moments.length === 0) return undefined;
  const last: Remembered = { sides: new Map() };
  const shifted = (pose: Pose, by: number): Pose => ({ at: add(pose.at, scale(way, by)), turn: pose.turn });
  let by = 0;
  // Until one whole round finds nothing too close. A move for one moment can bring them closer at another.
  for (let clear = 0, n = 0; clear < moments.length; n = (n + 1) % moments.length) {
    const moment = moments[n] as Moment;
    const [one, two] = which === 0 ? [shifted(moment.a, by), moment.b] : [moment.a, shifted(moment.b, by)];
    // The quick look is enough where there is plenty of room. Otherwise it takes the exact
    // distance, and never goes further than what is missing. So it stops at the first place with room.
    const quick = measure(a, one, b, two, last);
    if (quick.distance > 0 && quick.free >= room) {
      clear++;
      continue;
    }
    const missing = room - measure(a, one, b, two, last, true).distance;
    if (missing <= NOISE) {
      clear++;
      continue;
    }
    clear = 0;
    by = Math.ceil((by + missing - NOISE) / NICE_MM) * NICE_MM;
    if (by > furthest) return undefined;
  }
  return by;
}

/**
 * Whether a piece, or what hangs on it, would sit in another piece after a
 * move. A run only looks at pieces that move past each other, so it cannot see
 * this. What is joined may touch, so only going further in than before counts.
 */
function endsInside(
  { project, simulation }: Setup,
  shape: (id: InstanceId) => Outline,
  id: InstanceId,
  by: Vector,
): boolean {
  const mechanism = new Mechanism(project, simulation.start, new Set());
  const all = carriedBy(project, id);
  const placed = project.instances.flatMap((i) => {
    const pose = mechanism.pose(i.id);
    const solids = pose && shape(i.id);
    return pose && solids && solids.bodies.length > 0 ? [{ id: i.id, pose, solids }] : [];
  });
  return placed.some(
    (mine) =>
      all.has(mine.id) &&
      placed.some((other) => {
        if (all.has(other.id)) return false;
        const gap = (at: Vector) =>
          measure(mine.solids, { ...mine.pose, at }, other.solids, other.pose, undefined, true).distance;
        const after = gap(add(mine.pose.at, by));
        return after < -PRESSED && after < gap(mine.pose.at) - PRESSED;
      }),
  );
}

const at = (place: Vector) => place.map((n) => Number(n.toFixed(2)) + 0) as Vector;

/** A piece with all that hangs on it, this far from where it was. */
export function shifted(project: Project, id: InstanceId, by: Vector): Pick<Fix, "changes" | "records"> {
  const all = carriedBy(project, id);
  const shift = (from: Vector) => at(add(from, by));
  const records: ProjectRecord[] = [];
  const changes: Fix["changes"] = [];
  for (const instance of project.instances) {
    if (!all.has(instance.id) || instance.place.state !== "known") continue;
    const to = shift(instance.place.at_mm);
    records.push({ record: "instance", value: { ...instance, place: { ...instance.place, at_mm: to } } });
    const say = ([x, y, z]: Vector) => `x ${x}, y ${y}, z ${z} mm`;
    changes.push({ what: `Place of ${instance.name}`, before: say(at(instance.place.at_mm)), after: say(to) });
  }
  // What turns on it must go on turning about the same line of it.
  for (const joint of project.joints) {
    if (!all.has(joint.parent) || joint.moves.motion !== "turns") continue;
    records.push({
      record: "joint",
      value: { ...joint, moves: { ...joint.moves, about_mm: shift(joint.moves.about_mm) } },
    });
  }
  return { changes, records };
}

function moved(project: Project, id: InstanceId, way: Vector, axis: "x" | "y" | "z", by: number) {
  const sign = way.some((n) => n < 0) ? "-" : "+";
  return {
    kind: "move_piece" as const,
    text: `Move ${pieceName(project, id)} ${inMm(by)} in the ${sign}${axis} direction.`,
    ...shifted(project, id, scale(way, by)),
  };
}

export function lookAtMove(project: Project, id: InstanceId): string[] {
  const joint = project.joints.find((j) => j.child === id);
  const name = pieceName(project, id);
  return joint
    ? [
        `${name} is fixed to ${pieceName(project, joint.parent)}. openform does not check whether it still fits there, so look at how it is held.`,
      ]
    : [`openform does not know what holds ${name}, so check that it can be there.`];
}

/** Stops the joint while there is still room. */
function stopped(
  project: Project,
  { joint_id, position }: { joint_id: JointId; position: number },
  moments: Moment[],
  [a, b]: [Outline, Outline],
  room: number,
  today: string,
): Pick<Fix, "kind" | "text" | "changes" | "records" | "look_at"> | undefined {
  const joint = jointOf(project, joint_id);
  if (!joint || joint.moves.motion === "fixed") return undefined;
  const reached = moments.map(({ positions }) => positions.get(joint_id) ?? 0);
  const start = reached[0] ?? 0;
  const up = position > start;
  const last: Remembered = { sides: new Map() };
  let good: number | undefined;
  // In order of time, up to the first moment without enough room.
  for (const [n, moment] of moments.entries()) {
    if (measure(a, moment.a, b, moment.b, last, true).distance < room - NOISE) break;
    const here = reached[n] as number;
    if (good === undefined || (up ? here > good : here < good)) good = here;
  }
  if (good === undefined) return undefined;
  const stop = (up ? Math.floor(good / NICE_STOP + 1e-6) : Math.ceil(good / NICE_STOP - 1e-6)) * NICE_STOP + 0;
  if (up ? stop < start : stop > start) return undefined;
  const evidence: Evidence = { supplied_by: "openform", obtained: "calculated", source: "openform twin", date: today };
  return { kind: "stop_joint", ...withStop(project, joint, up ? "highest" : "lowest", stop, evidence) };
}

/** Another end for a joint that moves. */
export function withStop(
  project: Project,
  joint: Joint,
  end: "lowest" | "highest",
  stop: number,
  evidence: Evidence,
): Pick<Fix, "text" | "changes" | "records" | "look_at"> {
  const { moves } = joint;
  if (moves.motion === "fixed") throw new Error(`${joint.name} does not move.`);
  const turns = moves.motion === "turns";
  const now = moves[end];
  const limit = { state: "known" as const, number: stop, unit: turns ? ("deg" as const) : ("mm" as const), evidence };
  const where = inUnit(stop, turns);
  const motor = joint.driven_by && pieceName(project, joint.driven_by.motor);
  // A turning motor can drive a joint that slides, and its own position is then in degrees.
  const motorPart = project.instances.find((i) => i.id === joint.driven_by?.motor)?.part_id;
  const motorTurns = project.parts.find((p) => p.id === motorPart)?.actuator?.moves !== "slides";
  return {
    text: `Stop ${joint.name} at ${where}.`,
    changes: [
      {
        what: `${end === "highest" ? "Highest" : "Lowest"} position of ${joint.name}`,
        before: now.state === "known" ? inUnit(now.number, turns) : "Not known",
        after: where,
      },
    ],
    records: [{ record: "joint", value: { ...joint, moves: { ...moves, [end]: limit } } }],
    look_at: [
      `This figure stops nothing in the real product. Give the part a stop there${
        motor && joint.driven_by
          ? `, or change the sketch so that ${motor} goes no further than ${inUnit((stop - joint.driven_by.offset) / joint.driven_by.ratio, motorTurns)}`
          : ""
      }.`,
    ],
  };
}

/** The project as it is once these records are written. */
export function withRecords(project: Project, records: ProjectRecord[]): Project {
  const swap = <T extends { id: string }>(all: T[], kind: ProjectRecord["record"]) =>
    all.map((old) => {
      const found = records.find((r) => r.record === kind && (r.value as { id?: string }).id === old.id);
      return found ? (found.value as unknown as T) : old;
    });
  return { ...project, instances: swap(project.instances, "instance"), joints: swap(project.joints, "joint") };
}
