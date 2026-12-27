import type { Command, CommandError, Reply } from "@openform/contracts";
import { replies } from "@openform/contracts/samples";
import { describe, expect, it } from "vitest";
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
    expect(await session.addRequirement("Lifts 200 g", "should")).toBe(true);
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
    expect(await session.addRequirement("Lifts", "must")).toBe(false);
    expect(session.getState().error?.code).toBe("disk_full");
    const locked = fake(opened("", "r1", "read_only"));
    await locked.session.open("/arm");
    expect(await locked.session.addRequirement("Lifts", "must")).toBe(false);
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
