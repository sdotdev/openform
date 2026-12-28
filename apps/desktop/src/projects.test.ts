import type { Command, Notice, OpenedProject, Reply } from "@openform/contracts";
import { replies } from "@openform/contracts/samples";
import { expect, it } from "vitest";
import { Projects } from "./projects";
import { Session } from "./session";

const sample = () => {
  const reply = replies.find((r) => r.result === "done" && r.answer.answer === "project");
  if (reply?.result !== "done" || reply.answer.answer !== "project") throw new Error("no sample project");
  return structuredClone(reply.answer.value);
};

/** A core with a project in each folder. The name of the folder without its case is the id. */
function core() {
  const asked: Command[] = [];
  const told: Notice[] = [];
  /** Projects that cannot be saved now. */
  const full = new Set<string>();
  const answer = (command: Command) => {
    if (command.command === "open_project") {
      const id = command.args.folder.toLowerCase();
      const value: OpenedProject = sample();
      value.folder = command.args.folder;
      value.project.manifest = { ...value.project.manifest, id };
      value.project.brief = "";
      value.access = { mode: "read_write" };
      value.notices = told.splice(0);
      return { result: "done", answer: { answer: "project", value } };
    }
    if (command.command === "close_project") return { result: "done", answer: { answer: "done" } };
    if (command.command === "change_project" && !full.has(command.args.project_id)) {
      const value = { changes: [{ target: { record: "brief" as const }, revision: "r2" }], outside: [], notices: [] };
      return { result: "done", answer: { answer: "changed", value } };
    }
    return { result: "failed", error: { code: "disk_full", message: "The disk is full.", next_step: "Free some." } };
  };
  const ask = async (command: Command) => {
    asked.push(command);
    return { command_id: "c", ...answer(command) } as Reply;
  };
  const nothing = { read: () => ({ kept: [] }), write() {} };
  const projects = new Projects(() => new Session(ask, nothing));
  const open = async (folder: string) => {
    projects.home();
    await projects.getState().shown.open(folder);
    return projects.getState().shown;
  };
  return { projects, open, asked, told, full };
}

const ids = (projects: Projects) => projects.getState().open.map((s) => s.getState().opened?.project.manifest.id);
const shown = (projects: Projects) => projects.getState().shown.getState().opened?.project.manifest.id;

it("keeps every project open until its own close, and each keeps its typed text", async () => {
  const { projects, open, asked } = core();
  expect([ids(projects), shown(projects)]).toEqual([[], undefined]);
  const a = await open("a");
  a.type("Of a");
  const b = await open("b");
  const c = await open("c");
  expect([ids(projects), shown(projects)]).toEqual([["a", "b", "c"], "c"]);
  expect(asked.map((q) => q.command)).toEqual(["open_project", "open_project", "open_project"]);
  projects.show(a);
  expect(projects.getState().shown.getState().brief.text).toBe("Of a");
  expect(b.getState().brief.text).toBe("");
  // Another one than that on screen.
  await b.close();
  expect([ids(projects), shown(projects)]).toEqual([["a", "c"], "a"]);
  // The one beside it comes on screen, and at the end the first screen.
  await a.close();
  expect([ids(projects), shown(projects)]).toEqual([["c"], "c"]);
  await c.close();
  expect([ids(projects), shown(projects)]).toEqual([[], undefined]);
  expect(asked.filter((q) => q.command === "close_project")).toHaveLength(3);
});

it("shows a project that is open already, with its typed text and what was told", async () => {
  const { projects, open, told } = core();
  const a = await open("a");
  a.type("Typed");
  await open("b");
  told.push({ notice: "left_out", file: "x.json", why: "a copy" });
  // The same folder by another name.
  expect(await open("A")).toBe(a);
  expect(ids(projects)).toEqual(["a", "b"]);
  await expect.poll(() => a.getState().busy).toBeUndefined();
  expect(a.getState().brief.text).toBe("Typed");
  expect(a.getState().notices).toEqual([{ notice: "left_out", file: "x.json", why: "a copy" }]);
  // The first screen is as new, and can open the next.
  projects.home();
  expect(projects.getState().shown.getState()).toMatchObject({ opened: undefined, busy: undefined, notices: [] });
  await open("c");
  expect(ids(projects)).toEqual(["a", "b", "c"]);
});

it("does not take the screen from what the user went to meanwhile", async () => {
  const { projects, open } = core();
  const a = await open("a");
  projects.home();
  const opening = projects.getState().shown.open("b");
  projects.show(a);
  await opening;
  expect([ids(projects), shown(projects)]).toEqual([["a", "b"], "a"]);
});

it("closes the window only when the text of all of them is safe", async () => {
  const { projects, open, full } = core();
  const [a, b, c] = [await open("a"), await open("b"), await open("c")];
  a.type("Of a");
  b.type("Of b");
  full.add("b");
  expect(await projects.mayClose()).toBe(false);
  // The one with the reason is shown, and the others take text again.
  expect(shown(projects)).toBe("b");
  expect(b.getState().error?.message).toContain("window stayed open");
  expect([a, b, c].map((s) => s.getState().busy)).toEqual([undefined, undefined, undefined]);
  expect([a, b].map((s) => s.getState().brief.saved)).toEqual(["Of a", ""]);
  c.type("Of c");
  expect(c.getState().brief.text).toBe("Of c");
  full.clear();
  expect(await projects.mayClose()).toBe(true);
  expect([a, b, c].map((s) => s.getState().brief.saved)).toEqual(["Of a", "Of b", "Of c"]);
});

it("tells whoever listens, and sends off the text of all", async () => {
  const { projects, open } = core();
  let heard = 0;
  const stop = projects.subscribe(() => {
    heard += 1;
  });
  const [a, b] = [await open("a"), await open("b")];
  expect(heard).toBeGreaterThan(1);
  stop();
  a.type("1");
  b.type("2");
  await projects.save();
  expect([a, b].map((s) => s.getState().brief.saved)).toEqual(["1", "2"]);
});
