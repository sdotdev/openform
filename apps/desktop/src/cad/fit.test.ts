import type { FitPair } from "@openform/cad";
import type { Artifact, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, test } from "vitest";
import { exactOf, type FitReport, fitSources, inOrder, leftOpen, pairText, readFit, summary, toCompare } from "./fit";

const ids = (a: string, b: string) => ({ pieces: [a, b] as [string, string] });
const overlap = (shared_mm3: number): FitPair => ({
  ...ids("a", "b"),
  fit: "overlap",
  shared_mm3,
  thick_mm: 0.05,
  box_mm: { min: [-1, 0, 2], max: [1, 10, 4] },
});
const apart = (gap_mm: number): FitPair => ({
  ...ids("a", "c"),
  fit: "apart",
  gap_mm,
  at_mm: [
    [0, 0, 0],
    [0, 0, 1],
  ],
});
const touch: FitPair = { ...ids("b", "c"), fit: "touch", at_mm: [0, 0, 0] };
const unsure: FitPair = { ...ids("c", "d"), fit: "not_checked", why: "Too detailed." };
const report = (pairs: FitPair[], more: Partial<FitReport> = {}): FitReport => ({
  format: 1,
  pairs,
  far: 0,
  near_mm: 5,
  touch_mm: 0.001,
  not_checked: [],
  ...more,
});

test("what needs a look comes first, and nothing is said to fit", () => {
  const list = inOrder([apart(2), touch, overlap(1), apart(0.05), unsure, overlap(30)]);
  expect(list).toEqual([overlap(30), overlap(1), unsure, touch, apart(0.05), apart(2)]);
  expect(summary(report(list, { far: 3 }))).toBe(
    "2 pairs of pieces overlap, 1 touches, 5 are apart and 1 could not be compared.",
  );
  expect(summary(report([touch]))).toBe("1 touches.");
  expect(summary(report([]))).toBe("No two pieces could be compared.");
  expect(list.map(pairText)).toEqual([
    "They share 30 mm³, about 0.05 mm thick, around 0, 5, 3 mm.",
    "They share 1 mm³, about 0.05 mm thick, around 0, 5, 3 mm.",
    "Too detailed.",
    "They touch.",
    "0.05 mm apart.",
    "2 mm apart.",
  ]);
});

test("the place of an overlap keeps its sign, and is never minus zero", () => {
  const at = (x: number) =>
    pairText({ ...overlap(1), box_mm: { min: [x, x, 3], max: [x, x, 3] } } as FitReport["pairs"][number]);
  expect(at(-0.5)).toContain("around -0.5, -0.5, 3 mm");
  expect(at(-0.0994)).toContain("around -0.099, -0.099, 3 mm");
  expect(at(-0.0001)).toContain("around 0, 0, 3 mm");
  expect(at(-12.5)).toContain("around -12.5, -12.5, 3 mm");
});

test("a report that was changed by hand is read only when all of it is there", () => {
  const good = report([overlap(1), touch, apart(1), unsure], { not_checked: [{ piece: "e", why: "No shape." }] });
  expect(readFit(JSON.stringify(good))).toEqual(good);
  const bad: unknown[] = [
    null,
    [],
    { ...good, format: 0 },
    { ...good, pairs: undefined },
    { ...good, far: "1" },
    { ...good, not_checked: [{ piece: "e" }] },
    { ...good, pairs: [null] },
    { ...good, pairs: [{ ...touch, pieces: ["a"] }] },
    { ...good, pairs: [{ ...touch, at_mm: [0, 0] }] },
    { ...good, pairs: [{ ...touch, fit: "fits" }] },
    { ...good, pairs: [{ ...apart(1), gap_mm: null }] },
    { ...good, pairs: [{ ...overlap(1), box_mm: undefined }] },
    { ...good, pairs: [{ ...unsure, why: 4 }] },
  ];
  for (const one of bad) expect(() => readFit(JSON.stringify(one))).toThrow("damaged. Check again.");
  expect(() => readFit("{")).toThrow("damaged");
  expect(() => readFit(JSON.stringify({ format: 2 }))).toThrow("A newer openform");
});

const files = (...names: string[]) => names.map((path) => ({ path, bytes: 1, sha256: path }));
const shape = (id: string, part: string, ...names: string[]): Artifact => ({
  id,
  name: id,
  kind: "shape",
  about: { record: "part", id: part },
  versions: [{ version: 1, made_at: "", made_by: { who: "user" }, sources: [], files: files(...names) }],
});
const made = ["m/view.bin", "m/shape.json"];

test("the exact shape is the user's own file, or what the code gave, and never the simpler one", () => {
  const [one, two, three] = example.parts.map((p) => p.id) as [string, string, string];
  const project: Project = {
    ...example,
    artifacts: [
      shape("file", one, "a.step", "source.json"),
      shape("of file", one, ...made),
      shape("code", two, "b.js", "source.json"),
      shape("of code", two, ...made, "m/part.step"),
      shape("rough", three, ...made),
    ],
  };
  expect(exactOf(project, one)).toMatchObject({ artifact: { id: "file" }, cad: { path: "a.step" }, said: {} });
  expect(exactOf(project, two)).toMatchObject({ artifact: { id: "of code" }, cad: { path: "m/part.step" } });
  expect(exactOf(project, three)).toBeUndefined();
  const used = fitSources(project).flatMap((s) => (s.from === "artifact" ? [s.artifact_id] : []));
  expect(used.sort()).toEqual(["file", "of code"]);
  expect(fitSources(project).filter((s) => s.from === "record")).toHaveLength(project.instances.length);
});

test("a piece is compared only with an exact shape and a place, and the reason is named", () => {
  const [a, b, c] = example.instances as [Project["instances"][0], Project["instances"][0], Project["instances"][0]];
  const place = { state: "known", at_mm: [1, 2, 3], turn: [0, 0, 0, 1] } as const;
  const project = {
    ...example,
    joints: [],
    instances: [
      { ...a, id: "1", name: "One", part_id: "x", place },
      { ...a, id: "2", name: "Two", part_id: "x", place: { state: "unknown", reason: "" } },
      { ...b, id: "3", name: "Three", part_id: "y", place },
      { ...c, id: "4", name: "Four", part_id: "z", place },
      { ...c, id: "5", name: "Five", part_id: "z", place },
    ],
  } as Project;
  const { pieces, not_checked } = toCompare(
    project,
    (id) => id === "x",
    (id) => id !== "z",
  );
  expect(pieces).toEqual([{ id: "1", part_id: "x", at_mm: [1, 2, 3], turn: [0, 0, 0, 1] }]);
  expect(leftOpen(project, report([], { not_checked, far: 1 }))).toEqual([
    "Two: No place in the product yet.",
    "Three: Only a simpler shape for contact is known, and not the exact one.",
    "Four, Five: No 3D shape yet.",
    "1 pair is more than 5 mm apart, so the gap was not measured.",
    "How far a printer or a cutter is off. Real pieces need room for that.",
  ]);
});
