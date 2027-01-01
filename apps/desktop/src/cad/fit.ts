// The check of how the pieces fit: what it looks at, the report that is saved, and its words.
import type { Fit, FitPair } from "@openform/cad";
import type { Artifact, Project, SourceRef, StoredFile } from "@openform/contracts";
import { record } from "../results/sources";
import { filesOf, isCode, type Point } from "./files";

/** Stands for the part in the work and news about a check. No part has this id. */
export const FIT = "fit";
export const FIT_FILE = "checks/fit.json";
const TOOL = "openform fit";

export interface FitReport extends Omit<Fit, "tool"> {
  format: 1;
}

/** The last check, as it was saved. */
export type FitState =
  | {
      read: "done";
      report: FitReport;
      /** Missing in a project that is only read, where nothing is saved. */
      version?: number;
      made_at?: string;
      /** What has changed since, in the user's words, or nothing while it is not known. */
      since: string[] | undefined;
    }
  | { read: "failed"; why: string };

/** Where the exact shape of a part is: the user's own file, or the STEP file that its code gave. */
export function exactOf(
  project: Project,
  partId: string,
): { artifact: Artifact; cad: StoredFile; said?: StoredFile } | undefined {
  const { source, made } = filesOf(project, partId);
  if (source && !isCode(source.cad.path)) return source;
  return made?.step && { artifact: made.artifact, cad: made.step };
}

/** All that would change the answer. */
export function fitSources(project: Project): SourceRef[] {
  const parts = new Set(project.instances.map((i) => i.part_id));
  return [
    ...project.instances.map(({ id }) => record({ record: "instance", id }, "part_id", "place")),
    ...[...parts].flatMap((id): SourceRef[] => {
      const exact = exactOf(project, id);
      return exact ? [{ from: "artifact", artifact_id: exact.artifact.id }] : [];
    }),
  ];
}

/** Pieces that cannot be compared, with the reason, and the others. */
export function toCompare(
  { instances }: Project,
  exact: (partId: string) => boolean,
  drawn: (partId: string) => boolean,
) {
  const not_checked: Fit["not_checked"] = [];
  const pieces: { id: string; part_id: string; at_mm: Point; turn: number[] }[] = [];
  for (const { id, part_id, place } of instances) {
    if (!exact(part_id)) {
      const why = drawn(part_id)
        ? "Only a simpler shape for contact is known, and not the exact one."
        : "No 3D shape yet.";
      not_checked.push({ piece: id, why });
    } else if (place.state !== "known") not_checked.push({ piece: id, why: "No place in the product yet." });
    else pieces.push({ id, part_id, at_mm: place.at_mm, turn: place.turn });
  }
  return { pieces, not_checked };
}

export const fitOf = (project: Project): Artifact | undefined =>
  project.artifacts.find((a) => a.kind === "test_report" && a.latest.tool?.name === TOOL);

const isPoint = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x));
const isText = (t: unknown) => typeof t === "string";

function isPair(pair: FitPair | null): boolean {
  if (!Array.isArray(pair?.pieces) || pair.pieces.length !== 2 || !pair.pieces.every(isText)) return false;
  switch (pair.fit) {
    case "overlap":
      return (
        [pair.shared_mm3, pair.thick_mm].every(Number.isFinite) &&
        isPoint(pair.box_mm?.min) &&
        isPoint(pair.box_mm?.max)
      );
    case "touch":
      return isPoint(pair.at_mm);
    case "apart":
      return Number.isFinite(pair.gap_mm) && Array.isArray(pair.at_mm) && pair.at_mm.every(isPoint);
    case "not_checked":
      return isText(pair.why);
    default:
      return false;
  }
}

/** Reads the saved report, or says why it cannot. It comes from a folder that anything may have written to. */
export function readFit(text: string): FitReport {
  let read: FitReport | null = null;
  try {
    read = JSON.parse(text) as FitReport | null;
  } catch {
    // Said below.
  }
  if (read && typeof read.format === "number" && read.format > 1)
    throw new Error("A newer openform saved the last check. Update openform, or check again.");
  const good =
    read?.format === 1 &&
    [read.far, read.near_mm, read.touch_mm].every(Number.isFinite) &&
    Array.isArray(read.pairs) &&
    read.pairs.every(isPair) &&
    Array.isArray(read.not_checked) &&
    read.not_checked.every((n) => isText(n?.piece) && isText(n.why));
  if (!read || !good) throw new Error("The file of the last check is damaged. Check again.");
  return read;
}

// Words

const mm = (n: number) => `${n.toLocaleString("en", { maximumFractionDigits: 3 })} mm`;
const short = (n: number, digits: number) =>
  Number(n.toPrecision(digits)).toLocaleString("en", { maximumFractionDigits: 6 });
/** To 0.001 mm. Adding 0 takes the sign from minus zero, and from nothing else. */
const place = (n: number) => short(Math.round(n * 1000) / 1000 + 0, 3);

export function pairText(pair: FitPair): string {
  switch (pair.fit) {
    case "overlap": {
      const { min, max } = pair.box_mm;
      const middle = min.map((v, i) => place((v + (max[i] as number)) / 2));
      return `They share ${short(pair.shared_mm3, 3)} mm³, about ${short(pair.thick_mm, 2)} mm thick, around ${middle.join(", ")} mm.`;
    }
    case "touch":
      return "They touch.";
    case "apart":
      return `${mm(pair.gap_mm)} apart.`;
    case "not_checked":
      return pair.why;
  }
}

/** One glance at it. The rest of an overlap's numbers are behind "Numbers". */
export const pairShort = (pair: FitPair) =>
  pair.fit === "overlap" ? `About ${short(pair.thick_mm, 2)} mm into each other.` : pairText(pair);

/** What to ask the AI about one overlap. The user reads it in the chat's box before it is sent. */
export const fixRequest = (names: string, numbers: string) =>
  `openform's fit check says that these pieces overlap: ${names.replace(/\s+/g, " ")}. ${numbers} Please change the design so that they no longer do, unless the overlap is meant. Then run "check" and "fit", and tell me in a few words what you changed.`;

const ORDER = { overlap: 0, not_checked: 1, touch: 2, apart: 3 };

/** What needs a look first: the largest overlap, and the smallest gap. */
export const inOrder = (pairs: FitPair[]) =>
  [...pairs].sort(
    (a, b) =>
      ORDER[a.fit] - ORDER[b.fit] ||
      (a.fit === "overlap" && b.fit === "overlap" ? b.shared_mm3 - a.shared_mm3 : 0) ||
      (a.fit === "apart" && b.fit === "apart" ? a.gap_mm - b.gap_mm : 0),
  );

const count = (n: number, one: string, more: string) => (n ? [`${n} ${n === 1 ? one : more}`] : []);

export function summary({ pairs, far }: FitReport): string {
  const of = (fit: FitPair["fit"]) => pairs.filter((p) => p.fit === fit).length;
  const said = [
    ...count(of("overlap"), "pair of pieces overlaps", "pairs of pieces overlap"),
    ...count(of("touch"), "touches", "touch"),
    ...count(of("apart") + far, "is apart", "are apart"),
    ...count(of("not_checked"), "could not be compared", "could not be compared"),
  ];
  if (!said.length) return "No two pieces could be compared.";
  const [last, ...rest] = said.reverse();
  return `${rest.length ? `${rest.reverse().join(", ")} and ` : ""}${last}.`;
}

/** What the check says nothing about. There is always something. */
export function leftOpen(project: Project, { not_checked, far, near_mm }: FitReport): string[] {
  const why = new Map<string, string[]>();
  for (const { piece, why: reason } of not_checked) {
    const name = project.instances.find((i) => i.id === piece)?.name ?? "A piece that is gone";
    why.set(reason, [...(why.get(reason) ?? []), name]);
  }
  return [
    ...[...why].map(([reason, names]) => `${names.join(", ")}: ${reason}`),
    ...(far
      ? [`${far} ${far === 1 ? "pair is" : "pairs are"} more than ${near_mm} mm apart, so the gap was not measured.`]
      : []),
    ...(project.joints.length
      ? ["Joints were looked at here only as they are drawn. Joints beside the model moves each one through its range."]
      : []),
    "How far a printer or a cutter is off. Real pieces need room for that.",
  ];
}

/** A part that is made for this product: it has an exact shape, and it is no bought board or motor. */
export const printable = (project: Project, partId: string) => {
  const part = project.parts.find((p) => p.id === partId);
  // The shape of a bought part only shows where it sits. Anything with pins is electrical, and
  // anything from the library is a product that is sold: a battery holder is not printed.
  if (!part || part.pins.length || part.twin_model || part.settings.bought || part.settings.library) return false;
  return exactOf(project, partId) !== undefined;
};
