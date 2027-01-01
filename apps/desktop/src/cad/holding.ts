// What holds a piece, and how it can move on that: between the record of a joint and a form in words and figures.
import {
  type Instance,
  type Joint,
  newCommandId,
  type Part,
  type Project,
  type ProjectRecord,
  type Quantity,
  type RecordRef,
} from "@openform/contracts";
import { entryOf } from "@openform/library";
import { carriedBy, turnBy, type Vector } from "@openform/twin";
import { type Corners, poseOf, reach } from "./place";

/** Something outside the product holds it, such as the desk that it stands on. */
export const OUTSIDE = "outside";
/** The direction that the record has, when it is none of the choices. */
export const AS_IT_IS = "as it is";
export const SHAFT = "shaft";
export const AXES = ["x", "y", "z"] as const;

export interface Draft {
  /** The id of a piece, `OUTSIDE`, or empty when nothing is said yet. */
  by: string;
  how: "fixed" | "turns" | "slides";
  /** `SHAFT` for that of the piece that holds it, an axis, or `AS_IT_IS`. */
  along: string;
  /** It goes the other way round. */
  other: boolean;
  /** A point of the line that it turns about, in mm. */
  at: readonly string[];
  /** In degrees or mm from how it is drawn. Empty when it is not known. */
  lowest: string;
  highest: string;
  /** The id of the piece whose motor drives it, or empty. */
  motor: string;
  /** Where the motor stands when all is as drawn, in its own degrees. */
  stands: string;
  /** How far the piece goes for each degree of the motor. */
  ratio: string;
}

const text = (n: number) => String(Number(n.toFixed(3)) + 0);
const partOf = (project: Project, pieceId: string): Part | undefined => {
  const piece = project.instances.find((i) => i.id === pieceId);
  return project.parts.find((p) => p.id === piece?.part_id);
};
const jointOf = (project: Project, pieceId: string) => project.joints.find((j) => j.child === pieceId);

/** The line that the motor of a known part turns things about, where the piece stands. */
export function shaftOf(project: Project, pieceId: string): { at: Vector; axis: Vector } | undefined {
  const part = partOf(project, pieceId);
  const shaft = part?.actuator && entryOf(part)?.shaft;
  const pose = poseOf(project, pieceId);
  if (!shaft || !pose) return undefined;
  const at = turnBy(pose.turn, shaft.at_mm).map((n, a) => n + (pose.at[a] as number)) as Vector;
  return { at, axis: turnBy(pose.turn, shaft.axis) };
}

/** From where to where the motor of a piece goes by itself, in its own degrees. A plain motor has no such ends. */
export function reachOf(project: Project, pieceId: string): [number, number] | undefined {
  return reachOfMotor(partOf(project, pieceId)?.actuator);
}

export function reachOfMotor(motor: Part["actuator"]): [number, number] | undefined {
  const control = motor?.control;
  if (control?.control !== "pulse") return undefined;
  const { position_at_shortest: one, position_at_longest: two } = control;
  if (one.state !== "known" || two.state !== "known") return undefined;
  return [Math.min(one.number, two.number), Math.max(one.number, two.number)];
}

/** The pieces that can hold it: all but itself and what hangs on it. */
export const holders = (project: Project, pieceId: string): Instance[] => {
  const own = carriedBy(project, pieceId);
  return project.instances.filter((i) => !own.has(i.id));
};
export const motors = (project: Project): Instance[] =>
  project.instances.filter((i) => partOf(project, i.id)?.actuator !== undefined);

const PLAIN: Omit<Draft, "at"> = {
  by: "",
  how: "fixed",
  along: "x",
  other: false,
  lowest: "",
  highest: "",
  motor: "",
  stands: "",
  ratio: "1",
};

/** The form as the project has it now. */
export function draftOf(project: Project, piece: Instance, shape: Corners | undefined): Draft {
  const joint = jointOf(project, piece.id);
  const pose = poseOf(project, piece.id);
  const middle = (): string[] => {
    if (!pose) return ["0", "0", "0"];
    const { min, max } = reach(shape?.positions ?? new Float32Array(), pose);
    return min.map((n, a) => text((n + (max[a] as number)) / 2));
  };
  if (!joint) return { ...PLAIN, by: piece.held ? OUTSIDE : "", at: middle() };
  const { moves, parent, driven_by } = joint;
  if (moves.motion === "fixed") return { ...PLAIN, by: parent, at: middle() };
  const near = (one: Vector, two: Vector) => one.every((n, a) => Math.abs(n - (two[a] as number)) < 1e-6);
  const unit = (axis: number, sign: number) => [0, 1, 2].map((a) => (a === axis ? sign : 0)) as Vector;
  const axis = [0, 1, 2].find((a) => near(moves.axis, unit(a, 1)) || near(moves.axis, unit(a, -1)));
  const end = (q: Quantity) => (q.state === "known" ? text(q.number) : "");
  const ratio = driven_by?.ratio ?? 1;
  return {
    by: parent,
    how: moves.motion,
    along: axis === undefined ? AS_IT_IS : (AXES[axis] as string),
    other: axis !== undefined && near(moves.axis, unit(axis, -1)),
    at: moves.motion === "turns" ? moves.about_mm.map(text) : middle(),
    lowest: end(moves.lowest),
    highest: end(moves.highest),
    motor: driven_by?.motor ?? "",
    stands: driven_by ? text(-driven_by.offset / ratio) : "",
    // Whole, because a slide goes only a few thousandths of a mm for each degree.
    ratio: String(ratio),
  };
}

/** The ends that follow from those of the motor. */
function endsFrom(project: Project, draft: Draft): Pick<Draft, "lowest" | "highest"> {
  const ends = reachOf(project, draft.motor);
  const [stands, ratio] = [Number(draft.stands), Number(draft.ratio)];
  if (!ends || !draft.stands.trim() || !Number.isFinite(stands * ratio)) {
    return { lowest: draft.lowest, highest: draft.highest };
  }
  const [one, two] = ends.map((n) => (n - stands) * ratio) as [number, number];
  return { lowest: text(Math.min(one, two)), highest: text(Math.max(one, two)) };
}

/** What else follows from a choice, so that a piece on a servo needs only one. */
export function withChoice(project: Project, draft: Draft, change: Partial<Draft>): Draft {
  let next = { ...draft, ...change };
  const shaft = shaftOf(project, draft.by);
  // The line stays where it was, to change from there.
  if (draft.along === SHAFT && change.along && change.along !== SHAFT && shaft) next.at = shaft.at.map(text);
  const holds = change.by !== undefined && change.by !== draft.by;
  if (holds && partOf(project, next.by)?.actuator) {
    next = { ...next, how: "turns", motor: next.by, along: shaftOf(project, next.by) ? SHAFT : next.along };
  } else if (holds && next.along === SHAFT) next.along = "x";
  if (next.how === "fixed") return next;
  if (next.motor !== draft.motor) {
    const ends = reachOf(project, next.motor);
    // Most are put together with the servo in its middle.
    next.stands = !next.motor ? "" : ends ? text((ends[0] + ends[1]) / 2) : "0";
  }
  const moved = next.motor !== draft.motor || "stands" in change || "ratio" in change;
  return next.motor && moved ? { ...next, ...endsFrom(project, next) } : next;
}

const NOT_SAID = { state: "unknown", reason: "Not measured yet." } as const;
const today = () => new Date().toISOString().slice(0, 10);

function end(typed: string, unit: "deg" | "mm", before: Quantity | undefined): Quantity {
  if (!typed.trim()) return { state: "unknown", reason: "It is not decided yet where it stops." };
  const number = Number(typed);
  // The same figure keeps what it says about where it is from.
  if (before?.state === "known" && before.unit === unit && text(before.number) === text(number)) return before;
  return { state: "known", number, unit, evidence: { supplied_by: "user", obtained: "estimate", date: today() } };
}

/** The joint with its ends as typed, or what is wrong with them. An empty box is not decided yet. */
export function limited(joint: Joint, lowest: string, highest: string): Joint | { wrong: string } {
  const { moves } = joint;
  if (moves.motion === "fixed") return { wrong: "It does not move." };
  if ([lowest, highest].some((n) => !Number.isFinite(Number(n)))) return { wrong: "Give numbers for the ends." };
  // An end that is left out counts as in `ends` of swing.ts. With no way left, the joint would leave the panel.
  const far = moves.motion === "turns" ? 180 : 0;
  if (!((highest.trim() ? Number(highest) : far) > (lowest.trim() ? Number(lowest) : -far))) {
    return {
      wrong:
        moves.motion === "turns"
          ? "The first end must be lower than the second."
          : "Give two ends, the first lower than the second.",
    };
  }
  const unit = moves.motion === "turns" ? "deg" : "mm";
  return {
    ...joint,
    moves: { ...moves, lowest: end(lowest, unit, moves.lowest), highest: end(highest, unit, moves.highest) },
  };
}

export interface Change {
  write: ProjectRecord[];
  gone: RecordRef[];
}

/** What to save for the form, or what is wrong in it. */
export function changeOf(project: Project, piece: Instance, draft: Draft): Change | { wrong: string } {
  const before = jointOf(project, piece.id);
  const gone: RecordRef[] = before ? [{ record: "joint", id: before.id }] : [];
  const held = (held: boolean): ProjectRecord[] =>
    piece.held === held ? [] : [{ record: "instance", value: { ...piece, held } }];
  if (!draft.by) return { write: held(false), gone };
  if (draft.by === OUTSIDE) return { write: held(true), gone };
  const parent = project.instances.find((i) => i.id === draft.by);
  if (!parent) return { wrong: "The piece that holds it is no longer in the project. Choose another." };
  // A record with the wrong name says that it hangs on something else.
  const auto = (id: string) => `${piece.name} on ${project.instances.find((i) => i.id === id)?.name}`;
  const base = {
    id: before?.id ?? newCommandId(),
    name: before && before.name !== auto(before.parent) ? before.name : auto(parent.id),
    parent: parent.id,
    child: piece.id,
  };
  const save = (joint: Joint): Change => ({ write: [...held(false), { record: "joint", value: joint }], gone: [] });
  if (draft.how === "fixed") return save({ ...base, moves: { motion: "fixed" } });

  const numbers = [...(draft.how === "turns" ? draft.at : []), draft.lowest, draft.highest];
  if (numbers.some((n) => !Number.isFinite(Number(n)))) return { wrong: "Give numbers for the line and the ends." };
  if (draft.how === "turns" && draft.along !== SHAFT && draft.at.some((n) => !n.trim())) {
    return { wrong: "Give all three figures of the line that it turns about." };
  }
  if (draft.lowest.trim() && draft.highest.trim() && Number(draft.lowest) > Number(draft.highest)) {
    return { wrong: "The first end must not be higher than the second." };
  }
  const old = before?.moves.motion === draft.how ? before.moves : undefined;
  const shaft = shaftOf(project, draft.by);
  const chosen =
    draft.along === SHAFT
      ? shaft?.axis
      : draft.along === AS_IT_IS
        ? old?.axis
        : (AXES.map((name) => (name === draft.along ? 1 : 0)) as unknown as Vector);
  if (!chosen) return { wrong: "Choose the direction of the line." };
  const size = Math.hypot(...chosen) * (draft.other ? -1 : 1);
  const line = {
    axis: chosen.map((n) => n / size + 0) as Vector,
    lowest: end(draft.lowest, draft.how === "turns" ? "deg" : "mm", old?.lowest),
    highest: end(draft.highest, draft.how === "turns" ? "deg" : "mm", old?.highest),
    friction: old?.friction ?? NOT_SAID,
    to_start: old?.to_start ?? NOT_SAID,
  };
  const was = old?.motion === "turns" ? old.about_mm : [];
  // What nobody changed in the form stays as it was, to the last digit.
  const typed = (n: string, a: number) =>
    was[a] !== undefined && text(was[a]) === text(Number(n)) ? was[a] : Number(Number(n).toFixed(3));
  const at = draft.along === SHAFT && shaft ? shaft.at.map((n) => Number(n.toFixed(3))) : draft.at.map(typed);
  const joint: Joint = {
    ...base,
    moves:
      draft.how === "slides"
        ? { motion: "slides", ...line }
        : { motion: "turns", about_mm: at.map((n) => n + 0) as Vector, ...line },
  };
  // A geared joint stays geared: the form has no field for that.
  const geared = before?.parent === parent.id && before.moves.motion === draft.how ? before.follows : undefined;
  if (!draft.motor) return save({ ...joint, ...(geared && { follows: geared }) });
  if (!partOf(project, draft.motor)?.actuator) return { wrong: "The motor that drives it is not there any more." };
  const [ratio, stands] = [Number(draft.ratio), Number(draft.stands)];
  if (!draft.ratio.trim() || !Number.isFinite(ratio) || ratio === 0) {
    return { wrong: "Say how far it goes for each degree of the motor. It cannot be 0." };
  }
  if (!draft.stands.trim() || !Number.isFinite(stands)) return { wrong: "Say where the motor stands, as drawn." };
  const drive = before?.driven_by?.motor === draft.motor ? before.driven_by : undefined;
  const efficiency = drive?.efficiency ?? NOT_SAID;
  const stays = drive?.ratio === ratio && text(-drive.offset / ratio) === text(stands);
  const offset = stays ? drive.offset : Number((-stands * ratio).toFixed(6)) + 0;
  return save({
    ...joint,
    driven_by: { motor: draft.motor, ratio, offset, efficiency },
  });
}

/** From where to where the slider goes that shows the movement. */
export function showable(joint: Joint): [number, number] | undefined {
  const { moves } = joint;
  if (moves.motion === "fixed") return undefined;
  const far = moves.motion === "turns" ? 180 : 50;
  const low = moves.lowest.state === "known" ? moves.lowest.number : -far;
  const high = moves.highest.state === "known" ? moves.highest.number : far;
  return low < high ? [low, high] : undefined;
}
