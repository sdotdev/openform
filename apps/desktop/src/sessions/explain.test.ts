import { expect, test } from "vitest";
import { explain, within } from "./explain";
import type { Approval } from "./store";

const project = "C:\\Users\\a\\openform\\lamp";
const asked = (details: object, title = "x", askedBy: "agent" | "openform" = "agent") =>
  explain({ title, askedBy, details: { raw: null, ...details } } as Approval, project);

test("a command is one sentence that names the program and not its folders", () => {
  const command =
    '"C:\\\\windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command "Get-Content a.json"';
  const plain = asked({ command, folder: project });
  expect(plain.sentence).toBe("The agent asks to run a PowerShell command");
  // Nothing has checked the command, so the warning stays.
  expect(plain.warnings).toEqual(["A command can change or delete your files, and can start other programs."]);
});

test("a command that takes something away says so, and one outside the project says where", () => {
  for (const command of ["rm -r build", 'powershell -Command "Remove-Item a"', "git reset --hard HEAD"])
    expect(asked({ command }).warnings[0]).toBe("This command looks like it deletes files.");
  expect(asked({ command: "cargo build --color=never format.rs" }).kind).toBe("command");
  expect(asked({ command: "ls", folder: "C:\\Windows" }).warnings).toContain(
    "It runs outside your project, in C:\\Windows.",
  );
});

test("an address does not hide the command that comes with it", () => {
  const plain = asked({ command: "rm -r build", hosts: ["example.com"] });
  expect(plain).toMatchObject({ kind: "delete", sentence: "The agent asks to run rm and connect to example.com" });
  expect(plain.warnings).toEqual([
    "This command looks like it deletes files.",
    "What it sends to example.com leaves this computer.",
    "A command can change or delete your files, and can start other programs.",
  ]);
  expect(asked({ hosts: ["example.com"] }).sentence).toBe("The agent asks to connect to example.com");
});

test("files are counted and named, and a deletion is never only a change", () => {
  const files = [`${project}\\a.js`, `${project}\\b.json`, `${project}\\c.json`].map((path) => ({ path }));
  const made = asked({ files }, `Create ${files[0]?.path}, Create ${files[1]?.path}, Create ${files[2]?.path}`);
  expect(made).toMatchObject({ sentence: "The agent asks to create 3 files", named: "a.js, b.json and 1 more" });
  expect(made.warnings).toEqual([]);
  const gone = asked({ files: files.slice(0, 2) }, `Delete ${files[0]?.path}, Edit ${files[1]?.path}`);
  expect(gone).toMatchObject({ kind: "delete", sentence: "The agent asks to delete a file and change 1 more" });
  expect(asked({ files: [{ path: "C:\\other\\z" }] }).warnings).toContain("Outside your project: C:\\other\\z.");
});

test("a path is in the project only if it cannot lead out of it", () => {
  expect(within("c:/users/A/openform/LAMP/x", project)).toBe(true);
  expect(within("src/a.ino", project)).toBe(true);
  expect(within(`${project}\\..\\other`, project)).toBe(false);
  expect(within(`${project}-old\\a`, project)).toBe(false);
  expect(within("/home/a/Lamp", "/home/a/lamp")).toBe(false);
});

test("openform's own question keeps its title, with the project's folder left out", () => {
  expect(asked({}, `Start ${project}\\tool`, "openform").sentence).toBe("openform asks: Start tool");
});

test("what openform's check says is the sentence, and only it takes the general line away", () => {
  const command = "Get-Content a.json";
  const read = asked({ command, summary: "Read a.json", why_asked: "You asked to see every command.", danger: false });
  expect(read).toMatchObject({ sentence: "Read a.json", why: "You asked to see every command.", warnings: [] });
  expect(asked({ command: "rm a", summary: "Delete a", danger: false }).warnings).toEqual([
    "This command looks like it deletes files.",
  ]);
  expect(asked({ command, summary: "Read a.json" }).warnings).toHaveLength(1);
});

test("a deletion is said also with an address, or with a title of one word", () => {
  const both = asked({ command: "rm -rf build && curl https://a.b", hosts: ["https://a.b"] });
  expect(both.kind).toBe("delete");
  expect(both.warnings[0]).toBe("This command looks like it deletes files.");
  const acp = asked({ files: [{ path: "a" }], extra_access: ["This deletes files"] }, "Delete");
  expect(acp).toMatchObject({ kind: "delete", sentence: "The agent asks to delete a file" });
  expect(acp.warnings).toContain("This deletes files.");
});
