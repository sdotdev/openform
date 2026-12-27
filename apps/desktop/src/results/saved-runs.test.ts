import type { Artifact, CommandError, NewResult, OpenedProject, Project, Reply } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import type { Frame } from "@openform/twin";
import { expect, it } from "vitest";
import type { Session } from "../session";
import type { Ended, TwinStore } from "../twin/store";
import { resultOf, SavedRuns } from "./saved-runs";
import { madeFrom, type Tested } from "./sources";

const simulation = example.simulations[0] as (typeof example.simulations)[number];
const sources = madeFrom(example, simulation).map((source) => ({ source, revision: "r" }));
const frame = { simulated: true, seconds: 3, touches: [], contact_unsure: [] } as unknown as Frame;
const saved: Artifact = {
  id: "run-1",
  name: "My run",
  kind: "motion",
  about: { record: "simulation", id: simulation.id },
  versions: [
    {
      version: 1,
      made_at: "2026-12-27T12:00:00Z",
      made_by: { who: "user" },
      tool: { name: "openform twin", version: "1" },
      sources,
      files: [{ path: "tests/mine.json", bytes: 1, sha256: "a" }],
    },
  ],
};

function make(project: Project = example, access: OpenedProject["access"] = { mode: "read_write" }) {
  const results: NewResult[] = [];
  let answer: CommandError | undefined;
  let late: Reply["result"] = "done";
  let tell = () => {};
  let ended: Ended | undefined;
  const twin = {
    subscribe: (listener: () => void) => {
      tell = listener;
    },
    getState: () => ({ ended }),
  } as unknown as TwinStore;
  const session = {
    getState: () => ({ opened: { project, access } }),
    saveResult: async (result: NewResult) => {
      results.push(result);
      return answer;
    },
    ask: async () =>
      ({
        command_id: "c",
        result: late,
        answer: {
          answer: "out_of_date",
          value: [
            {
              artifact_id: "run-1",
              because: [
                { cause: "changed", source: sources.find((s) => JSON.stringify(s).includes('"id":"lid"'))?.source },
              ],
            },
          ],
        },
      }) as Reply,
  } as unknown as Session;
  const store = new SavedRuns(twin, session);
  return {
    store,
    results,
    refuse: (error: CommandError) => {
      answer = error;
    },
    mute: () => {
      late = "failed";
    },
    end: async (tested: Tested = { sources }) => {
      ended = { project, simulation, frame, tested };
      tell();
      tell();
      await new Promise((done) => setTimeout(done));
    },
  };
}
const withSaved = { ...example, artifacts: [...example.artifacts, saved] };

it("saves a run once, with its sources, and as the next version of the same result", async () => {
  const first = make();
  await first.end();
  expect(first.results).toMatchObject([
    {
      name: `Run: ${simulation.name}`,
      kind: "motion",
      about: { record: "simulation", id: simulation.id },
      sources,
      files: [{ path: `runs/${simulation.id}.json` }],
    },
  ]);
  const content = first.results[0]?.files[0]?.content;
  expect(JSON.parse(content?.content ?? "")).toEqual({ ...frame, clashes: [] });
  const next = make(withSaved);
  await next.end();
  // The user's own name and place for it stay.
  expect(next.results).toMatchObject([{ id: "run-1", name: "My run", files: [{ path: "tests/mine.json" }] }]);
});

it("saves nothing that nobody can say what it tested, or in a project that is open for reading only", async () => {
  const lost = make();
  await lost.end({ unknown: "The project folder has changed." });
  expect(lost.results).toEqual([]);
  expect(lost.store.getState().problem).toBe("The project folder has changed.");
  const reading = make(example, { mode: "read_only", why: { reason: "open_elsewhere" } });
  await reading.end();
  expect(reading.results).toEqual([]);
  expect(reading.store.getState().problem).toBeUndefined();
});

it("says why a result was not saved, until one is", async () => {
  const { store, refuse, end } = make();
  refuse({ code: "disk_full", message: "The disk is full.", next_step: "Free some space." });
  await end();
  expect(store.getState()).toMatchObject({ saving: false, problem: "The disk is full. Free some space." });
});

it("tells what changed and what was added, and nothing while it does not know", async () => {
  const { store, mute } = make(withSaved);
  expect(store.since(withSaved, simulation, saved)).toBeUndefined();
  await store.look(withSaved);
  expect(store.since(withSaved, simulation, saved)).toEqual(["where Lid is"]);
  const lid = example.instances.find((i) => i.id === "lid") as Project["instances"][number];
  const more = { ...withSaved, instances: [...example.instances, { ...lid, id: "hat", name: "Hat" }] };
  mute();
  await store.look(more);
  expect(store.since(more, simulation, saved)).toBeUndefined();
});

it("does not take somebody else's result for its own", () => {
  const theirs = { ...saved, versions: saved.versions.map(({ tool: _tool, ...v }) => v) };
  expect(resultOf({ ...example, artifacts: [theirs] }, simulation)).toBeUndefined();
  expect(resultOf(withSaved, simulation)?.id).toBe("run-1");
});
