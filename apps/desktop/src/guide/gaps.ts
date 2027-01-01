// What a design or a project leaves out of the picture of the product. A piece is
// drawn only with a shape and a place, and openform says so where one is missing.

import type { Project } from "@openform/contracts";
import { filesOf } from "../cad/files";
import { visible } from "../sessions/visible";
import type { Design } from "./blocks";

export interface Gaps {
  /** The names of what has no shape. */
  noShape: string[];
  /** The names of what has no place. */
  noPlace: string[];
}

export const anyGap = ({ noShape, noPlace }: Gaps) => noShape.length + noPlace.length > 0;

/** Names can come from anywhere, and these words go to an agent. */
const plain = (text: string) => visible(text).replace(/\s+/g, " ");

/**
 * The parts of a design that would be missing from the model. A part with no pins
 * that nothing holds, such as a screw, gets no piece and is only on the list.
 */
export function designGaps({ parts, joints }: Design): Gaps {
  const joined = new Set(joints.flatMap(({ piece, on }) => [piece.part, ...(on === "outside" ? [] : [on.part])]));
  const made = parts.filter((p) => p.known || p.shape || p.pins.length > 0 || joined.has(p.id));
  return {
    noShape: made.filter((p) => !p.known && !p.shape).map((p) => p.name),
    noPlace: made.filter((p) => (p.known || p.shape) && p.at.length < p.count).map((p) => p.name),
  };
}

/**
 * The pieces of a project that the model cannot draw. `drawn` says which parts
 * the screen has a shape for besides those that the records name.
 */
export function projectGaps(project: Project, drawn: (partId: string) => boolean = () => false): Gaps {
  // A band or a string has no shape of its own: it is drawn along the way it runs.
  const instances = project.instances.filter((i) => !i.strung);
  // A source file alone draws nothing: it is the shape made from it that does.
  const shaped = (partId: string) => filesOf(project, partId).made !== undefined || drawn(partId);
  return {
    noShape: instances.filter((i) => !shaped(i.part_id)).map((i) => i.name),
    noPlace: instances.filter((i) => shaped(i.part_id) && i.place.state !== "known").map((i) => i.name),
  };
}

/**
 * What a design left out and the project still does not have. A design that
 * only adds what was missing may leave the rest as it is.
 */
export function stillMissing(design: Design, project: Project): Gaps {
  const gaps = designGaps(design);
  const drawn = projectGaps(project);
  const pieces = (name: string) => {
    const part = project.parts.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
    return part ? project.instances.filter((i) => i.part_id === part.id) : [];
  };
  const lacking = (names: string[], lacks: string[]) =>
    names.filter((name) => {
      const own = pieces(name);
      return !own.length || own.some((i) => lacks.includes(i.name));
    });
  return { noShape: lacking(gaps.noShape, drawn.noShape), noPlace: lacking(gaps.noPlace, drawn.noPlace) };
}

/** What the agent is asked for, when the gaps are in a design that nothing was added from. */
export const designRequest = (gaps: Gaps, failed: readonly string[] = []) =>
  [
    "openform: your design is not complete, so the model does not show the whole product.",
    ...(gaps.noShape.length ? [`No shape: ${gaps.noShape.map(plain).join(", ")}.`] : []),
    ...(gaps.noPlace.length ? [`No "at" for every piece: ${gaps.noPlace.map(plain).join(", ")}.`] : []),
    ...(failed.length ? [`These shapes could not be made: ${failed.map(plain).join("; ")}.`] : []),
    'Please hand over the design block again with the same part names, and a shape and an "at" for each of these. A bought part gets a shape that looks like it, at its usual size, and "bought": true.',
  ].join("\n");

/** What the agent is asked for, when the gaps are in the project. */
export const projectRequest = (gaps: Gaps) =>
  [
    "The 3D model in openform does not show the whole product.",
    ...(gaps.noShape.length ? [`These pieces have no shape: ${gaps.noShape.map(plain).join(", ")}.`] : []),
    ...(gaps.noPlace.length ? [`These pieces have no place: ${gaps.noPlace.map(plain).join(", ")}.`] : []),
    'Please add what is missing to the project (read the skills "records" and "shapes"; a bought part gets a shape that looks like it, at its usual size, and the setting "bought"). Then run "check" and "fit", look at the shapes with "shape", and compare with the sketch in the brief. Tell me anything that is still missing.',
  ].join("\n");
