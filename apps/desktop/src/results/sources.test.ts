import type { Command, OpenedProject, Project, Reply, SourceAt, SourceRef } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { added, asTheyAre, lookUp, madeFrom, revisionOf, sourceName } from "./sources";

const simulation = example.simulations[0] as (typeof example.simulations)[number];
const opened = (project: Project = example, revisions: OpenedProject["revisions"] = []) =>
  ({ project, revisions, folder: "/x", access: { mode: "read_write" }, notices: [] }) as OpenedProject;
/** A core that knows every source, and gives each a revision made from its words. */
const core =
  (changed?: string) =>
  async (command: Command): Promise<Reply> => {
    if (command.command === "read_versions") {
      const value = example.artifacts.filter((a) => a.id === command.args.artifact_id).map((a) => a.latest);
      return { command_id: "c", result: "done", answer: { answer: "versions", value } };
    }
    if (command.command !== "look_up_sources") throw new Error(command.command);
    const value = command.args.sources.map((source) => {
      const words = JSON.stringify(source);
      return { source, revision: changed && words.includes(changed) ? "new" : `was ${words}` };
    });
    return { command_id: "c", result: "done", answer: { answer: "sources", value } };
  };
const whole = (id: string): SourceRef => ({ from: "record", target: { record: "instance", id }, fields: [] });

it("names all that a run is made from, and only the parts that are placed", () => {
  const spare = { ...(example.parts[0] as Project["parts"][number]), id: "spare" };
  const shape = { ...(example.artifacts[0] as Project["artifacts"][number]), id: "arm-shape", kind: "shape" as const };
  const about = (id: string) => ({ ...shape, id: `${id}-shape`, about: { record: "part" as const, id } });
  const project = {
    ...example,
    parts: [...example.parts, spare],
    artifacts: [...example.artifacts, about("arm"), about("spare")],
  };
  const all = madeFrom(project, simulation).map((s) =>
    s.from === "record" ? `${s.target.record} ${"id" in s.target ? s.target.id : ""}` : JSON.stringify(s),
  );
  for (const { id } of example.instances) expect(all).toContain(`instance ${id}`);
  for (const { id } of example.joints) expect(all).toContain(`joint ${id}`);
  for (const { id } of example.wires) expect(all).toContain(`wire ${id}`);
  expect(all).toContain(`simulation ${simulation.id}`);
  expect(all).toContain("part arm");
  expect(all).not.toContain("part spare");
  expect(all).toContain('{"from":"artifact","artifact_id":"firmware"}');
  expect(all).toContain('{"from":"artifact","artifact_id":"arm-shape"}');
  expect(all).not.toContain('{"from":"artifact","artifact_id":"spare-shape"}');
  // A report about the project is no source of a run.
  expect(all).not.toContain('{"from":"artifact","artifact_id":"reach"}');
});

it("looks them all up, and refuses when the folder no longer holds what is on screen", async () => {
  const lid = whole("lid");
  const revisions = [{ target: { record: "instance" as const, id: "lid" }, revision: `was ${JSON.stringify(lid)}` }];
  const tested = await lookUp(core(), opened(example, revisions), simulation);
  if ("unknown" in tested) throw new Error(tested.unknown);
  expect(tested.sources.map((s) => s.source)).toEqual(madeFrom(example, simulation));
  expect(await lookUp(core('"id":"lid"'), opened(example, revisions), simulation)).toEqual({
    unknown: "The project folder has changed since openform read it. Reload the project, and try again.",
  });
});

it("keeps the version of the firmware that ran, also when there is a newer one", async () => {
  const firmware = example.artifacts.find((a) => a.id === "firmware") as Project["artifacts"][number];
  const first = firmware.latest;
  // As the core has it for this version: see `reach.json` among the fixtures.
  expect(await revisionOf(first)).toBe(
    example.artifacts.find((a) => a.id === "reach")?.latest.sources.find((s) => s.source.from === "artifact")?.revision,
  );
  const newer = { ...firmware, latest: { ...first, version: 2, files: [] } };
  const project = { ...example, artifacts: example.artifacts.map((a) => (a.id === "firmware" ? newer : a)) };
  const revision = async (of: Project) => {
    const tested = await lookUp(core(), opened(of), simulation);
    return "sources" in tested && tested.sources.find((s) => s.source.from === "artifact")?.revision;
  };
  expect(await revision(project)).toBe(await revisionOf(first));
  // Nor does it take the folder's word for what is newest: another program can have added one since the project was read.
  expect(await revision(example)).toBe(await revisionOf(first));
});

it("says why, when the version of the firmware that ran cannot be read", async () => {
  const firmware = example.artifacts.find((a) => a.id === "firmware") as Project["artifacts"][number];
  const newer = { ...firmware, latest: { ...firmware.latest, version: 2 } };
  const project = { ...example, artifacts: example.artifacts.map((a) => (a.id === "firmware" ? newer : a)) };
  const error = { code: "damaged", message: "Version 1 is missing.", next_step: "Restore it.", conflicts: [] };
  const ask = async (command: Command) =>
    command.command === "read_versions" ? ({ command_id: "c", result: "failed", error } as Reply) : core()(command);
  expect(await lookUp(ask, opened(project), simulation)).toEqual({ unknown: "Version 1 is missing. Restore it." });
});

it("names a shape in the version on screen, which is the one that is read", async () => {
  const [artifact] = example.artifacts;
  const version = artifact?.latest;
  if (!artifact || !version) throw new Error("The example has no result.");
  // The core answers with another revision, as when another program has saved a newer version.
  const tested = await asTheyAre(core(), opened(), [{ from: "artifact", artifact_id: artifact.id }]);
  expect("sources" in tested && tested.sources[0]?.revision).toBe(await revisionOf(version));
});

it("finds what was added since, and says it in the user's words", () => {
  const before: SourceAt[] = madeFrom(example, simulation).map((source) => ({ source, revision: "r" }));
  expect(added(example, simulation, before)).toEqual([]);
  const lid = example.instances.find((i) => i.id === "lid") as Project["instances"][number];
  const more = { ...example, instances: [...example.instances, { ...lid, id: "hat", name: "Hat" }] };
  expect(added(more, simulation, before).map((s) => sourceName(more, s))).toEqual(["where Hat is"]);
});
