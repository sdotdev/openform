// What a saved result found, in words. The file itself is data for openform, and is never shown as it is.
import type { Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import { leftOpen, pairShort, readFit, summary } from "../cad/fit";

export interface Report {
  found: string[];
  /** What it says nothing about. */
  open: string[];
}

const figure = (n: number) => Number(n.toFixed(1)).toLocaleString("en");

/** Nothing for text that is not data: what a program printed, or a page that somebody wrote. */
export function readReport(text: string, project: Project): Report | undefined {
  if (!text.trimStart().startsWith("{")) return undefined;
  try {
    const data = JSON.parse(text) as Frame & { clashes?: string[] };
    return data.simulated ? ran(data, project) : fitted(text, project);
  } catch {
    return { found: ["openform cannot read this saved result. Run it again."], open: [] };
  }
}

function fitted(text: string, project: Project): Report {
  const report = readFit(text);
  const name = (id: string) => project.instances.find((i) => i.id === id)?.name ?? "A piece that is gone";
  return {
    found: [
      summary(report),
      ...report.pairs
        .filter((p) => p.fit === "overlap")
        .map((p) => `${name(p.pieces[0])} and ${name(p.pieces[1])}: ${pairShort(p)}`),
    ],
    open: leftOpen(project, report),
  };
}

function ran(frame: Frame & { clashes?: string[] }, project: Project): Report {
  const problems = (frame.problems ?? []).map((p) => p.text);
  const clashes = frame.clashes ?? [];
  const moved = Object.entries(frame.joints ?? {}).flatMap(([id, at]) => {
    const joint = project.joints.find((j) => j.id === id);
    if (!joint || joint.moves.motion === "fixed") return [];
    const unit = joint.moves.motion === "turns" ? "°" : " mm";
    return [`${joint.name} ended at ${figure(at.position)}${unit}.`];
  });
  const lights = Object.entries(frame.readings ?? {}).flatMap(([id, reading]) => {
    const name = project.instances.find((i) => i.id === id)?.name;
    if (!name || reading.kind !== "light" || reading.lit === "unknown") return [];
    return [`${name} was ${reading.lit === "yes" ? "on" : "off"} at the end.`];
  });
  return {
    found: [
      ...clashes,
      ...problems,
      ...(clashes.length || problems.length ? [] : ["Nothing hit anything, and no problem was found."]),
      ...moved,
      ...lights,
      `Ran for ${figure(frame.seconds)} s of simulated time.`,
    ],
    open: [...(frame.limits ?? []), ...(frame.estimates ?? []).map((e) => `${e} is an estimate.`)],
  };
}
