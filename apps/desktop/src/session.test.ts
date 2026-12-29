import type { Command, CommandError, Reply } from "@openform/contracts";
import { replies } from "@openform/contracts/samples";
import { describe, expect, it } from "vitest";
import type { DraftStore, Drafts } from "./drafts";
import { Session } from "./session";

type Answer = Extract<Reply, { result: "done" }>["answer"];
type CommandResult = { result: "done"; answer: Answer } | { result: "failed"; error: CommandError };

const done = (answer: Answer): CommandResult => ({
  result: "done",
  answer,
});

/** The sample project the contracts ship, opened for writing. */
function opened(brief: string, revision: string, mode: "read_write" | "read_only" = "read_write") {
  const sample = replies.find((r) => r.result === "done" && r.answer.answer === "project") as Reply & {
    result: "done";
  };
  if (sample.answer.answer !== "project") throw new Error("no sample project");
  const value = structuredClone(sample.answer.value);
  value.project.brief = brief;
  value.revisions = [{ target: { record: "brief" }, revision }];
  value.access = mode === "read_write" ? { mode } : { mode, why: { reason: "not_allowed" } };
  value.notices = [];
  return done({ answer: "project", value });
}

const changed = (revision: string) =>
  done({
    answer: "changed",
    value: { changes: [{ target: { record: "brief" }, revision }], outside: [], notices: [] },
  });

const conflict = (text: string, revision: string): CommandResult => ({
  result: "failed",
  error: {
    code: "conflict",
    message: "It changed.",
    next_step: "Read it again.",
    conflicts: [{ target: { record: "brief" }, now: { record: { record: "brief", value: text }, revision } }],
  },
});

const failed: CommandResult = {
  result: "failed",
  error: { code: "disk_full", message: "The disk is full.", next_step: "Free some space." },
};

/** A core that gives the next answer in the list, and keeps what it was asked. */
function fake(...answers: CommandResult[]) {
  const asked: Command[] = [];
  const session = new Session(async (command) => {
    asked.push(command);
    const next = answers.shift();
    if (!next) throw new Error(`nothing left to answer ${command.command}`);
    return { command_id: "c", ...next };
  });
  return { session, asked, answers };
}

const basedOn = (command: Command | undefined) =>
  command?.command === "change_project" && command.args.edits[0]?.edit === "write"
    ? command.args.edits[0].based_on
    : "not a write";

describe("the brief", () => {
  it("is saved from the revision it was read at, then from the new one", async () => {
    const { session, asked } = fake(opened("Lift", "r1"), changed("r2"), changed("r3"));
    await session.open("/arm");
    session.type("Lift it");
    await session.save();
    session.type("Lift it high");
    await session.save();
    expect(asked.slice(1).map(basedOn)).toEqual(["r1", "r2"]);
    expect(session.getState().brief.saved).toBe("Lift it high");
  });

  it("is not sent when nothing changed, or when the project is read only", async () => {
    const same = fake(opened("Lift", "r1"));
    await same.session.open("/arm");
    await same.session.save();
    const locked = fake(opened("Lift", "r1", "read_only"));
    await locked.session.open("/arm");
    locked.session.type("Other");
    await locked.session.save();
    expect([same.asked.length, locked.asked.length]).toEqual([1, 1]);
  });

  it("saves again what was typed while a save was on its way", async () => {
    const { session, asked } = fake(opened("", "r1"), changed("r2"), changed("r3"));
    await session.open("/arm");
    session.type("a");
    const saving = session.save();
    session.type("ab");
    await Promise.all([saving, session.save()]);
    expect(asked).toHaveLength(3);
    expect(session.getState().brief.saved).toBe("ab");
  });

  it("keeps both texts after a conflict, and saves nothing until the user picks", async () => {
    const { session, asked, answers } = fake(opened("Lift", "r1"), conflict("Theirs", "r9"));
    await session.open("/arm");
    session.type("Mine");
    await session.save();
    await session.save();
    expect(asked).toHaveLength(2);
    expect(session.getState().brief).toMatchObject({ text: "Mine", theirs: { text: "Theirs" } });
    answers.push(changed("r10"));
    await session.keepMine();
    expect(basedOn(asked[2])).toBe("r9");
    expect(session.getState().brief).toMatchObject({ saved: "Mine", theirs: undefined });
  });

  it("can take the other text instead", async () => {
    const { session } = fake(opened("Lift", "r1"), conflict("Theirs", "r9"));
    await session.open("/arm");
    session.type("Mine");
    await session.save();
    session.keepTheirs();
    expect(session.getState().brief).toMatchObject({ text: "Theirs", saved: "Theirs", revision: "r9" });
  });

  it("stays in the editor when a save fails, and the project stays open", async () => {
    const { session } = fake(opened("Lift", "r1"), failed, failed);
    await session.open("/arm");
    session.type("Mine");
    await session.save();
    expect(await session.close()).toBe(false);
    expect(session.getState()).toMatchObject({ brief: { text: "Mine", problem: { code: "disk_full" } } });
    expect(session.getState().opened).toBeDefined();
  });

  it("survives reading the folder again, and shows a change made meanwhile", async () => {
    const { session } = fake(opened("Lift", "r1"), opened("Theirs", "r2"));
    await session.open("/arm");
    session.type("Mine");
    await session.reload();
    expect(session.getState().brief).toMatchObject({ text: "Mine", theirs: { text: "Theirs", revision: "r2" } });
  });
});

describe("opening and closing", () => {
  it("says why a project did not open", async () => {
    const { session } = fake(failed);
    expect(await session.open("/arm")).toBe(false);
    expect(session.getState()).toMatchObject({ opened: undefined, busy: undefined, error: { code: "disk_full" } });
  });

  it("saves before it closes", async () => {
    const { session, asked } = fake(opened("", "r1"), changed("r2"), done({ answer: "done" }));
    await session.open("/arm");
    session.type("Kept");
    expect(await session.close()).toBe(true);
    expect(asked.map((c) => c.command)).toEqual(["open_project", "change_project", "close_project"]);
    expect(session.getState().opened).toBeUndefined();
  });

  it("closes though it was pressed while the folder was being read again", async () => {
    const { session, asked } = fake(opened("", "r1"), opened("", "r1"), done({ answer: "done" }));
    await session.open("/arm");
    const reading = session.reload();
    expect(await session.close()).toBe(true);
    await reading;
    expect(asked.map((c) => c.command)).toEqual(["open_project", "open_project", "close_project"]);
  });

  it("does not start a second open while one is on its way", async () => {
    const { session, asked } = fake(opened("", "r1"));
    const first = session.open("/arm");
    expect(await session.open("/other")).toBe(false);
    await first;
    expect(asked).toHaveLength(1);
  });
});

describe("a requirement added by hand", () => {
  it("is written as a new record, and the project is read again", async () => {
    const { session, asked } = fake(opened("", "r1"), changed("r2"), opened("", "r1"));
    await session.open("/arm");
    session.typeRequirement({ text: "Lifts 200 g", priority: "should" });
    expect(await session.addRequirement()).toBe(true);
    const [, write, read] = asked;
    expect(write?.command === "change_project" && write.args.edits[0]).toMatchObject({
      edit: "write",
      record: { record: "requirement", value: { text: "Lifts 200 g", priority: "should" } },
    });
    expect(basedOn(write)).toBeUndefined();
    expect(read?.command).toBe("open_project");
  });

  it("says why when it is refused, and is not written in a read-only project", async () => {
    const { session, asked } = fake(opened("", "r1"), failed);
    await session.open("/arm");
    session.typeRequirement({ text: "Lifts" });
    expect(await session.addRequirement()).toBe(false);
    expect(session.getState().requirement.problem?.code).toBe("disk_full");
    const locked = fake(opened("", "r1", "read_only"));
    await locked.session.open("/arm");
    locked.session.typeRequirement({ text: "Lifts" });
    expect(await locked.session.addRequirement()).toBe(false);
    expect(locked.asked).toHaveLength(1);
    expect(asked).toHaveLength(2);
  });
});

/** A core whose answers are given by hand, to set the order they arrive in. */
function deferred() {
  const asked: { command: Command; answer: (result: CommandResult) => void }[] = [];
  const session = new Session(
    (command) =>
      new Promise((resolve) => {
        asked.push({ command, answer: (result) => resolve({ command_id: "c", ...result }) });
      }),
  );
  return { session, asked };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function openedDeferred() {
  const core = deferred();
  const first = core.session.open("/arm");
  core.asked[0]?.answer(opened("A", "r1"));
  await first;
  return core;
}

describe("work that overlaps", () => {
  it("reads again when a save finishes while the folder is being read", async () => {
    const { session, asked } = await openedDeferred();
    const reload = session.reload();
    session.type("B");
    const save = session.save();
    asked[2]?.answer(changed("r2"));
    await save;
    asked[1]?.answer(opened("A", "r1"));
    await settle();
    asked[3]?.answer(opened("B", "r2"));
    await reload;
    expect(session.getState().brief).toMatchObject({ text: "B", saved: "B", revision: "r2" });
  });

  it("writes and removes what there is one of on top of what is there", async () => {
    const core = deferred();
    const first = core.session.open("/arm");
    const reply = opened("A", "r1") as Reply & { result: "done" };
    if (reply.answer.answer === "project")
      reply.answer.value.revisions.push({ target: { record: "up" }, revision: "u1" });
    core.asked[0]?.answer(reply);
    await first;
    void core.session.write([{ record: "up", value: [0, 1, 0] }]);
    void core.session.remove([{ record: "up" }]);
    const edits = core.asked.slice(1).map((a) => (a.command.command === "change_project" ? a.command.args.edits : []));
    expect(edits).toEqual([
      [expect.objectContaining({ edit: "write", based_on: "u1" })],
      [expect.objectContaining({ edit: "remove", based_on: "u1" })],
    ]);
  });

  it("takes no more text once closing has begun", async () => {
    const { session, asked } = await openedDeferred();
    const close = session.close();
    await settle();
    session.type("too late");
    expect(session.getState().brief.text).toBe("A");
    asked[1]?.answer(done({ answer: "done" }));
    expect(await close).toBe(true);
  });

  it("lets the window close only when the text is saved", async () => {
    const { session, asked } = await openedDeferred();
    session.type("B");
    const refused = session.mayClose();
    asked[1]?.answer(failed);
    expect(await refused).toBe(false);
    expect(session.getState().error?.message).toContain("window stayed open");
    const allowed = session.mayClose();
    asked[2]?.answer(changed("r2"));
    expect(await allowed).toBe(true);
  });
});

const notice = (file: string) => ({ notice: "left_out", file, why: "a copy" }) as const;

function withNotice(result: CommandResult, file: string): CommandResult {
  if (result.result !== "done") return result;
  const value = (result.answer as { value: { notices: unknown[] } }).value;
  value.notices = [notice(file)];
  return result;
}

function memory(): DraftStore & { kept: Map<string, Drafts> } {
  const kept = new Map<string, Drafts>();
  return {
    kept,
    read: (id) => structuredClone(kept.get(id) ?? { kept: [] }),
    write: (id, drafts) => void kept.set(id, structuredClone(drafts)),
  };
}

describe("after the second review", () => {
  it("reads again, and does not give a copy an id twice", async () => {
    const { session, asked } = await openedDeferred();
    const work = session.makeIndependent();
    session.type("B");
    const save = session.save();
    asked[2]?.answer(changed("r2"));
    await save;
    asked[1]?.answer(withNotice(opened("A", "r1"), "first.json"));
    await settle();
    expect(asked[3]?.command.command).toBe("open_project");
    asked[3]?.answer(opened("B", "r2"));
    await work;
    expect(session.getState().notices).toEqual([notice("first.json")]);
  });

  it("keeps what the reply to an added requirement told", async () => {
    const { session } = fake(opened("", "r1"), withNotice(changed("r2"), "kept.json"), opened("", "r1"));
    await session.open("/arm");
    session.typeRequirement({ text: "Lifts" });
    await session.addRequirement();
    expect(session.getState().notices).toEqual([notice("kept.json")]);
  });

  it("stops saying text is unsaved once it is saved", async () => {
    const { session } = fake(opened("", "r1"), failed, changed("r2"));
    await session.open("/arm");
    session.type("B");
    expect(await session.mayClose()).toBe(false);
    await session.save();
    expect(session.getState().error).toBeUndefined();
  });

  it("refuses to close over a half typed requirement", async () => {
    const { session, asked } = fake(opened("", "r1"));
    await session.open("/arm");
    session.typeRequirement({ text: "Lif" });
    expect(await session.close()).toBe(false);
    expect(session.getState()).toMatchObject({ refusedBy: "requirements", busy: undefined });
    expect(asked).toHaveLength(1);
  });

  it("locks the editor while the window closes", async () => {
    const { session } = fake(opened("", "r1"));
    await session.open("/arm");
    expect(await session.mayClose()).toBe(true);
    session.type("too late");
    session.typeRequirement({ text: "too late" });
    expect(session.getState()).toMatchObject({ brief: { text: "" }, requirement: { text: "" } });
  });

  it("uses the same id when an add is tried again, and adds nothing twice", async () => {
    const { session, asked, answers } = fake(opened("", "r1"), failed);
    await session.open("/arm");
    session.typeRequirement({ text: "Lifts" });
    await session.addRequirement();
    const first = asked[1];
    if (first?.command !== "change_project" || first.args.edits[0]?.edit !== "write") throw new Error("no write");
    const record = first.args.edits[0].record;
    if (record.record !== "requirement") throw new Error("no requirement");
    const arrived: CommandResult = {
      result: "failed",
      error: {
        code: "conflict",
        message: "It changed.",
        next_step: "Read it again.",
        conflicts: [{ target: { record: "requirement", id: record.value.id }, now: { record, revision: "q1" } }],
      },
    };
    answers.push(arrived, opened("", "r1"));
    expect(await session.addRequirement()).toBe(true);
    expect(asked.map((c) => c.command)).toEqual(["open_project", "change_project", "change_project", "open_project"]);
    expect(JSON.stringify(asked[2])).toContain(record.value.id);
  });

  it("keeps typed text as a draft until the core has saved it, and offers it without applying it", async () => {
    const store = memory();
    const replies = [opened("disk", "r1"), changed("r2")];
    const make = () =>
      new Session(async () => {
        const next = replies.shift();
        if (!next) throw new Error("nothing left");
        return { command_id: "c", ...next };
      }, store);
    const first = make();
    await first.open("/arm");
    const id = first.getState().opened?.project.manifest.id ?? "";
    first.type("typed");
    expect(store.kept.get(id)?.live).toEqual({ text: "typed", revision: "r1" });
    await first.save();
    expect(store.kept.get(id)?.live).toBeUndefined();

    first.type("typed, then the power went");
    replies.push(opened("typed", "r2"));
    const second = make();
    await second.open("/arm");
    expect(second.getState()).toMatchObject({
      brief: { text: "typed", saved: "typed" },
      offered: { text: "typed, then the power went" },
    });
    // Typing something else does not write over the draft that waits.
    second.type("new words");
    expect(store.kept.get(id)?.kept.map((d) => d.text)).toEqual(["typed, then the power went"]);
    second.takeDraft();
    expect(second.getState().brief.text).toBe("typed, then the power went");
    expect(second.getState().offered?.text).toBe("new words");
    second.dropDraft();
    expect(second.getState().offered).toBeUndefined();
  });
});

describe("writing records", () => {
  const material = { id: "pla", name: "PLA", family: "filament" as const, properties: {} };
  const record = { record: "material" as const, value: material };

  /** Opened with one material on record. */
  const withMaterial = () => {
    const reply = opened("", "r1");
    if (reply.result === "done" && reply.answer.answer === "project") {
      reply.answer.value.revisions.push({ target: { record: "material", id: "pla" }, revision: "m1" });
    }
    return reply;
  };

  it("writes on top of the revision that was read, and reads the project again", async () => {
    const { session, asked } = fake(withMaterial(), changed("r1"), withMaterial());
    await session.open("/work/x");
    const other = { ...record, value: { ...material, id: "new" } };
    expect(await session.write([record, other])).toBeUndefined();
    expect(asked.map((c) => c.command)).toEqual(["open_project", "change_project", "open_project"]);
    const edits = asked[1]?.command === "change_project" ? asked[1].args.edits : [];
    expect(edits).toEqual([
      { edit: "write", record, based_on: "m1" },
      // A record that is new has nothing to be on top of.
      { edit: "write", record: other },
    ]);
  });

  it("says why when the record changed meanwhile, and reads it again", async () => {
    const { session, asked } = fake(withMaterial(), conflict("", "r2"), withMaterial());
    await session.open("/work/x");
    expect((await session.write([record]))?.code).toBe("conflict");
    expect(asked.at(-1)?.command).toBe("open_project");
  });

  it("takes away what is there, and skips what is gone already", async () => {
    const { session, asked } = fake(withMaterial(), changed("r1"), withMaterial());
    await session.open("/work/x");
    const gone = { record: "part" as const, id: "gone" };
    expect(await session.remove([{ record: "material", id: "pla" }, gone])).toBeUndefined();
    expect(asked[1]?.command === "change_project" && asked[1].args.edits).toEqual([
      { edit: "remove", target: { record: "material", id: "pla" }, based_on: "m1" },
    ]);
  });

  it("writes and takes away in one change", async () => {
    const { session, asked } = fake(withMaterial(), changed("r1"), withMaterial());
    await session.open("/work/x");
    const other = { ...record, value: { ...material, id: "new" } };
    expect(await session.write([other], [{ record: "material", id: "pla" }])).toBeUndefined();
    expect(asked.filter((c) => c.command === "change_project")).toHaveLength(1);
    expect(asked[1]?.command === "change_project" && asked[1].args.edits).toEqual([
      { edit: "remove", target: { record: "material", id: "pla" }, based_on: "m1" },
      { edit: "write", record: other },
    ]);
  });

  it("saves a result, keeps what the reply told, and reads the project again", async () => {
    const notice = { notice: "kept", path: "cad/x.stl" } as never;
    const saved: Reply = {
      command_id: "",
      result: "done",
      answer: {
        answer: "saved",
        value: {
          result: { artifact_id: "a", version: 1 },
          changed: { changes: [], outside: [], notices: [notice] },
        },
      },
    };
    const { session, asked } = fake(withMaterial(), saved, withMaterial());
    await session.open("/work/x");
    const result = { id: "a", name: "A", kind: "shape" as const, sources: [], files: [] };
    expect(await session.saveResult(result)).toBeUndefined();
    expect(asked.map((c) => c.command)).toEqual(["open_project", "save_result", "open_project"]);
    expect(session.getState().notices).toEqual([notice]);
  });

  it("has read the project when a write returns, also while another write is being read", async () => {
    let revision = 1;
    let held: (() => void) | undefined;
    const session = new Session(async (command) => {
      if (command.command !== "open_project") return { command_id: "c", ...changed("r1") };
      const reply = withMaterial();
      if (reply.result === "done" && reply.answer.answer === "project") {
        const found = reply.answer.value.revisions.find((r) => r.target.record === "material");
        if (found) found.revision = `m${revision}`;
      }
      // The second reading is slow.
      if (revision === 2 && !held) await new Promise<void>((done) => (held = done));
      return { command_id: "c", ...reply };
    });
    await session.open("/work/x");
    revision = 2;
    const first = session.write([record]);
    await new Promise((done) => setTimeout(done, 0));
    let second = false;
    const other = session.write([{ ...record, value: { ...material, id: "new" } }]).then(() => (second = true));
    await new Promise((done) => setTimeout(done, 0));
    expect(second).toBe(false);
    held?.();
    await Promise.all([first, other]);
    expect(session.getState().opened?.revisions.find((r) => r.target.record === "material")?.revision).toBe("m2");
  });

  it("writes nothing to a project that cannot be changed", async () => {
    const { session, asked } = fake(opened("", "r1", "read_only"));
    await session.open("/work/x");
    expect((await session.write([record]))?.code).toBe("read_only");
    expect(asked).toHaveLength(1);
  });
});

describe("reading again after agents changed something", () => {
  it("shows what they changed, without looking busy", async () => {
    const { session, asked } = await openedDeferred();
    const seen: (string | undefined)[] = [];
    session.subscribe(() => seen.push(session.getState().busy));
    const reading = session.refresh();
    asked.at(-1)?.answer(opened("Theirs", "r2"));
    await reading;
    expect(session.getState().opened?.project.brief).toBe("Theirs");
    expect(seen).toEqual([undefined]);
  });
  it("does not put an older reading over what the user did meanwhile", async () => {
    const { session, asked } = await openedDeferred();
    const quiet = session.refresh();
    const old = asked.at(-1);
    const loud = session.reload();
    asked.at(-1)?.answer(opened("New", "r3"));
    await loud;
    old?.answer(opened("Old", "r2"));
    // It gave way, and says so, so that whoever needs the folder reads it again.
    expect(await quiet).toBe(false);
    expect(session.getState().opened?.project.brief).toBe("New");
  });
  it("lets the reading end before the project is closed, and does not bring it back", async () => {
    const { session, asked } = await openedDeferred();
    const quiet = session.refresh();
    const reading = asked.at(-1);
    const close = session.close();
    await settle();
    expect(asked.at(-1)?.command.command).toBe("open_project");
    reading?.answer(opened("Late", "r2"));
    await quiet;
    await settle();
    expect(asked.at(-1)?.command.command).toBe("close_project");
    asked.at(-1)?.answer({ result: "done", answer: { answer: "done" } });
    expect(await close).toBe(true);
    expect(session.getState().opened).toBeUndefined();
  });
  it("keeps typed text, and does not tell of a reading that failed", async () => {
    const { session, asked } = await openedDeferred();
    session.type("Mine");
    const reading = session.refresh();
    asked.at(-1)?.answer(failed);
    await reading;
    const { error, brief } = session.getState();
    expect([error, brief.text]).toEqual([undefined, "Mine"]);
  });
});
