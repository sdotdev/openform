// What a run is made from, so that its saved result says which version it tested.
import type {
  ArtifactVersion,
  OpenedProject,
  Project,
  RecordField,
  RecordRef,
  Simulation,
  SourceAt,
  SourceRef,
} from "@openform/contracts";
import type { Ask } from "../session";
import { versionOf } from "./versions";

/** The sources as they were before the run, or why nobody can say what they were. */
export type Tested = { sources: SourceAt[] } | { unknown: string };

export const record = (target: RecordRef, ...fields: RecordField[]): SourceRef => ({ from: "record", target, fields });

/**
 * All that would change a run. It has to grow with what the app gives to the
 * twin: materials and friction come in once it is given weights.
 */
export function madeFrom(project: Project, simulation: Simulation): SourceRef[] {
  const parts = new Set(project.instances.map((i) => i.part_id));
  const firmware = new Set(simulation.boards.map((b) => b.firmware.artifact_id));
  const shape = ({ kind, about }: Project["artifacts"][number]) =>
    kind === "shape" && about?.record === "part" && parts.has(about.id);
  return [
    record({ record: "simulation", id: simulation.id }),
    ...(simulation.up ? [] : [record({ record: "up" })]),
    ...project.instances.map(({ id }) => record({ record: "instance", id }, "part_id", "place")),
    ...project.parts
      .filter((p) => parts.has(p.id))
      .map(({ id }) =>
        record(
          { record: "part", id },
          "mass",
          "pins",
          "joined_pins",
          "actuator",
          "shared_limits",
          "settings",
          "twin_model",
        ),
      ),
    ...project.joints.map(({ id }) => record({ record: "joint", id }, "parent", "child", "moves", "driven_by")),
    ...project.wires.map(({ id }) => record({ record: "wire", id }, "from", "to")),
    // New words ask for something else than what was checked.
    ...[...new Set(simulation.checks?.map((c) => c.requirement_id))].map((id) => record({ record: "requirement", id })),
    ...project.artifacts
      .filter((a) => firmware.has(a.id) || shape(a))
      .map((a): SourceRef => ({ from: "artifact", artifact_id: a.id })),
  ];
}

/** The revision of a version that need not be the current one, as the contracts work it out. */
export async function revisionOf({ files }: ArtifactVersion): Promise<string> {
  const lines = files.map(({ sha256, path }) => `${sha256} ${path}\n`).join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lines));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const key = (source: SourceRef) =>
  source.from === "record"
    ? `${source.target.record} ${"id" in source.target ? source.target.id : ""}`
    : source.from === "artifact"
      ? `artifact ${source.artifact_id}`
      : `file ${source.path}`;

/** Asks for the sources before the run reads anything else, so that a change meanwhile shows. */
export async function lookUp(ask: Ask, opened: OpenedProject, simulation: Simulation): Promise<Tested> {
  const { project } = opened;
  const found = await asTheyAre(ask, opened, madeFrom(project, simulation));
  if ("unknown" in found) return found;
  for (const { firmware } of simulation.boards) {
    const source = found.sources.find(
      ({ source: s }) => s.from === "artifact" && s.artifact_id === firmware.artifact_id,
    );
    if (!source) continue;
    // The run names the version of its firmware. The folder can have a newer one, that this screen has not read yet.
    try {
      const used = await versionOf(ask, project, firmware);
      if (used) source.revision = await revisionOf(used);
    } catch (error) {
      return { unknown: error instanceof Error ? error.message : String(error) };
    }
  }
  return found;
}

/**
 * The sources as the folder has them, if it still holds what is on screen. A
 * result is named in the version on screen, because that one is read. The folder
 * can have a newer one, and then what is made from this one is out of date.
 */
export async function asTheyAre(ask: Ask, opened: OpenedProject, wanted: SourceRef[]): Promise<Tested> {
  const { project, revisions } = opened;
  // Each record as a whole too, to see that the folder still holds what is on screen.
  const whole = wanted.flatMap((s) => (s.from === "record" ? [record(s.target)] : []));
  const reply = await ask({
    command: "look_up_sources",
    args: { project_id: project.manifest.id, sources: [...wanted, ...whole] },
  });
  if (reply.result === "failed") return { unknown: `${reply.error.message} ${reply.error.next_step}` };
  if (reply.answer.answer !== "sources" || reply.answer.value.length !== wanted.length + whole.length)
    return { unknown: "openform gave an answer that this screen does not understand. Restart openform." };
  const [sources, now] = [reply.answer.value.slice(0, wanted.length), reply.answer.value.slice(wanted.length)];
  const read = new Map(revisions.map((r) => [key(record(r.target)), r.revision]));
  if (now.some(({ source, revision }) => read.has(key(source)) && read.get(key(source)) !== revision))
    return { unknown: "The project folder has changed since openform read it. Reload the project, and try again." };
  for (const at of sources) {
    const { source } = at;
    const version = source.from === "artifact" && project.artifacts.find((a) => a.id === source.artifact_id)?.latest;
    if (version) at.revision = await revisionOf(version);
  }
  return { sources };
}

/** What the run would be made from now, and the saved result was not. */
export function added(project: Project, simulation: Simulation, sources: SourceAt[]): SourceRef[] {
  return addedTo(sources, madeFrom(project, simulation));
}

export function addedTo(sources: SourceAt[], now: SourceRef[]): SourceRef[] {
  const had = new Set(sources.map(({ source }) => key(source)));
  return now.filter((source) => !had.has(key(source)));
}

/** What the user calls a source. */
export function sourceName(project: Project, source: SourceRef): string {
  const named = (all: { id: string; name: string }[], id: string) => all.find((r) => r.id === id)?.name ?? id;
  if (source.from === "file") return source.path;
  if (source.from === "artifact") return named(project.artifacts, source.artifact_id);
  const { target } = source;
  switch (target.record) {
    case "simulation":
      return "what happens in the run";
    case "up":
      return "which way is up";
    case "instance":
      return `where ${named(project.instances, target.id)} is`;
    case "part":
      return named(project.parts, target.id);
    case "joint":
      return named(project.joints, target.id);
    case "wire":
      return "a wire";
    case "requirement":
      return "the words of a requirement";
    default:
      return target.record;
  }
}
