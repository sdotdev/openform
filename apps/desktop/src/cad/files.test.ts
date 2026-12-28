import type { Made } from "@openform/cad";
import type { Geometry, Part, Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { folderName, safeName } from "../names";
import {
  codeName,
  fileName,
  filesOf,
  freeFolder,
  fromBase64,
  isCode,
  isNeeded,
  languageOf,
  packView,
  readShape,
  readSource,
  shapeFile,
  toBase64,
  unpackView,
  weighsThis,
} from "./files";
import { contactDoubt, sizeProblem, sizeText, volumeText } from "./words";

const view = {
  positions: Float32Array.of(0, 0, 0, 1.5, 0, 0, 0, -2, 0.25),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
  triangles: Uint32Array.of(0, 1, 2),
  colours: [{ colour: "#ff0000", triangles: 1 }],
  mesh_mm: 0.1,
};
const quantity = { state: "unknown", reason: "It is open." } as const;
const made = {
  from: { sha256: "ab", unit_mm: 1, options: {}, tool: { name: "cad", version: "1" } },
  view,
  geometry: { volume: quantity, centre: quantity, volume_inertia: quantity },
  contact: { solids: [], past_mm: 0.02, mesh_mm: 0.02 },
  notes: ["A note."],
} as unknown as Made;
const shape = shapeFile(made);

it("a part's code says its language by its ending", () => {
  expect(codeName("Desk arm", "build123d")).toMatch(/\.py$/);
  expect(codeName("Desk arm", "part code")).toMatch(/\.js$/);
  expect(["cad/a/a.py", "cad/a/a.js", "cad/a/a.step"].map(languageOf)).toEqual(["build123d", "part code", undefined]);
  expect(isCode("cad/a/a.step")).toBe(false);
});

describe("the triangles", () => {
  it("come back as they were, with and without normals", () => {
    const { mesh_mm: _, ...mesh } = view;
    expect(unpackView(packView(view), shape.view)).toEqual(mesh);
    const bare = { ...view, normals: null };
    expect(unpackView(packView(bare), { ...shape.view, normals: false }).normals).toBeNull();
  });

  it("are little-endian: positions, normals, then corner numbers", () => {
    const bytes = packView(view);
    expect(bytes.length).toBe(4 * (9 + 9 + 3));
    expect([...bytes.slice(12, 16)]).toEqual([0, 0, 0xc0, 0x3f]);
    expect([...bytes.slice(-8)]).toEqual([1, 0, 0, 0, 2, 0, 0, 0]);
  });

  it("are refused when the file does not fit what is said about it", () => {
    const bytes = packView(view);
    const bad = (change: (b: Uint8Array) => Uint8Array, about = shape.view) =>
      expect(() => unpackView(change(bytes.slice()), about)).toThrow("Make its shape again.");
    bad((b) => b.slice(4));
    bad((b) => b, { ...shape.view, corners: 2 });
    bad((b) => b, { ...shape.view, colours: [{ colour: null, triangles: 2 }] });
    bad(() => new Uint8Array(), { ...shape.view, corners: 0, triangles: 0, colours: [] });
    // A corner that is not there, and one that is nowhere.
    bad((b) => b.fill(9, 72, 73));
    bad((b) => b.fill(255, 0, 4));
  });
});

describe("shape.json", () => {
  it("says how large the part is and how close its contact is", () => {
    expect(shape.box_mm).toEqual({ min: [0, -2, 0], max: [1.5, 0, 0.25] });
    expect(shape.contact).toEqual({ past_mm: 0.02, mesh_mm: 0.02 });
    expect(readShape(JSON.stringify(shape))).toEqual(shape);
  });

  it("is refused when it is damaged or newer", () => {
    expect(() => readShape(JSON.stringify({ ...shape, format: 2 }))).toThrow("A newer openform");
    for (const text of [
      "{",
      JSON.stringify({ ...shape, box_mm: null }),
      JSON.stringify({ ...shape, contact: null }),
      JSON.stringify({ ...shape, notes: [1] }),
      JSON.stringify({ ...shape, view: { ...shape.view, colours: [{ colour: "url(x)", triangles: 1 }] } }),
    ]) {
      expect(() => readShape(text)).toThrow("is damaged");
    }
    expect(() => readShape("null")).toThrow();
  });
});

it("reads what the user said about a file, and never guesses", () => {
  expect(readSource('{"format":1,"unit_mm":25.4,"bodies":[0,2]}')).toEqual({
    format: 1,
    unit_mm: 25.4,
    bodies: [0, 2],
  });
  expect(readSource('{"format":1,"sizes":{"width":60}}')).toEqual({ format: 1, sizes: { width: 60 } });
  for (const bad of [
    "",
    "null",
    '{"format":1,"sizes":{"width":"60"}}',
    '{"format":1,"sizes":null}',
    '{"format":2}',
    '{"format":1,"unit_mm":0}',
    '{"format":1,"bodies":[-1]}',
  ]) {
    expect(() => readSource(bad)).toThrow("Open the file again.");
  }
});

it("carries bytes of any length as text", () => {
  for (const n of [0, 1, 2, 3, 3 * 8192, 3 * 8192 + 1]) {
    const bytes = Uint8Array.from({ length: n }, (_, k) => (k * 7) % 256);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  }
});

it("makes names that every system takes", () => {
  expect(safeName('a/b\\c:<d>"|?*e', "x")).toBe("a b c d e");
  expect(safeName("../../etc", "x")).toBe("etc");
  expect(["con.old", "COM¹", "lpt³.step"].map((n) => safeName(n, "x"))).toEqual(["x", "x", "x"]);
  // Half an emoji cannot be saved.
  expect(safeName(`${"a".repeat(59)}😀b`, "x")).toBe(`${"a".repeat(59)}😀`);
  expect(safeName("\u202e. ", "x")).toBe("x");
  expect(safeName(`${"a".repeat(59)}. b`, "x")).toBe("a".repeat(59));
  expect(fileName("Lid.STP", "STEP")).toBe("Lid.STP");
  // What is in the file counts, not what it is called.
  expect(fileName("lid.stl", "STEP")).toBe("lid.step");
  expect(fileName("part.solids.json", "STL")).toBe("part.solids.json.stl");
});

it("gives a new project a folder name that every system takes", () => {
  expect(["Desk arm", " Größe: 2/3? ", "con", "COM1.v2", "...", "\u202eab"].map(folderName)).toEqual([
    "desk-arm",
    "größe-2-3",
    "project-con",
    "project-com1.v2",
    "",
    "ab",
  ]);
});

describe("the results of a part", () => {
  const artifact = (id: string, part: string, ...paths: string[]) => ({
    id,
    name: id,
    kind: "shape",
    about: { record: "part", id: part },
    latest: { version: 1, files: paths.map((path) => ({ path, bytes: 1, sha256: "a" })) },
  });
  const project = {
    artifacts: [
      artifact("file", "lid", "cad/Lid/source.json", "cad/Lid/lid.step"),
      artifact("made", "lid", "cad/Lid/made/view.bin", "cad/Lid/made/part.solids.json", "cad/Lid/made/shape.json"),
      artifact("other", "arm", "cad/Lid 2/arm.stl", "cad/Lid 2/source.json"),
    ],
  } as unknown as Project;

  it("are found by what is in them", () => {
    const { source, made } = filesOf(project, "lid");
    expect([source?.artifact.id, source?.cad.path]).toEqual(["file", "cad/Lid/lid.step"]);
    expect([made?.artifact.id, made?.view.path]).toEqual(["made", "cad/Lid/made/view.bin"]);
    expect(filesOf(project, "arm").made).toBeUndefined();
    expect(filesOf(project, "none")).toEqual({});
  });

  it("get a folder that no other part has, also where capitals do not count", () => {
    expect(freeFolder(project, "LID")).toBe("cad/LID 3");
    expect(freeFolder(project, "Li")).toBe("cad/Li");
  });
});

it("writes sizes and volumes so that they can be read", () => {
  expect(sizeText([1234.56, 10, 0.04])).toBe("1,234.6 × 10 × 0.04 mm");
  const volume = (number: number) => volumeText({ state: "known", number, unit: "mm3" } as never);
  expect([volume(999), volume(1000), volume(331938)]).toEqual(["999 mm³", "1 cm³", "332 cm³"]);
  expect(volumeText({ state: "unknown", reason: "It is open." })).toBe("Volume not known. It is open.");
});

it("doubts contact only where it is off by more than the twin allows", () => {
  expect(contactDoubt({ past_mm: 0.2, mesh_mm: 0.2 })).toBeUndefined();
  expect(contactDoubt({ past_mm: 7.26, mesh_mm: 0.1 })).toContain("up to 7.26 mm too early");
  expect(contactDoubt({ past_mm: 0.1, mesh_mm: 0.5 })).toContain("0.5 mm into each other");
  expect(contactDoubt({ why_none: "It is open." })).toContain("It is open.");
});

it("sees when a weight was worked out from another shape", () => {
  const known = (number: number, supplied_by: string) =>
    ({
      volume: { state: "known", number, unit: "mm3", evidence: { supplied_by } },
      centre: { state: "known", at_mm: [1, 2, 3] },
      volume_inertia: { state: "known", moments: [1, 1, 1], products: [0, 0, 0] },
    }) as unknown as Geometry;
  const now = { ...shape, geometry: known(8, "openform") };
  const mass = (geometry: Geometry) => ({ from: "calculated", geometry }) as unknown as Part["mass"];
  // The core writes that the user vouches for it.
  expect(weighsThis(mass(known(8, "user")), now)).toBe(true);
  expect(weighsThis(mass(known(9, "user")), now)).toBe(false);
  // Another way to make the same shape gives other last digits.
  expect(weighsThis(mass(known(8 - 1e-14, "user")), now)).toBe(true);
  expect(weighsThis(mass(known(8.00001, "user")), now)).toBe(false);
  expect(weighsThis(mass(shape.geometry), now)).toBe(false);
  expect(weighsThis({ from: "supplied" } as Part["mass"], now)).toBe(true);
});

it("knows which parts something else needs", () => {
  const project = {
    parts: [{ id: "lid" }, { id: "arm" }],
    instances: [
      { id: "lid-1", part_id: "lid" },
      { id: "arm-1", part_id: "arm" },
    ],
    joints: [{ id: "hinge", between: ["arm-1", null] }],
    artifacts: [{ id: "file", about: { record: "part", id: "lid" } }],
  } as unknown as Project;
  expect(isNeeded(project, "lid")).toBe(false);
  expect(isNeeded(project, "arm")).toBe(true);
});

it("takes a size only when the code can", () => {
  const size = { id: "n", label: "Holes", value: 2, min: 1, max: 4, unit: "count" as const };
  expect(["1", "4", " 2 "].map((t) => sizeProblem(size, t))).toEqual([undefined, undefined, undefined]);
  expect(sizeProblem(size, "2.5")).toBe("Give a whole number.");
  expect(sizeProblem({ ...size, unit: "deg" }, "2.5")).toBeUndefined();
  for (const bad of ["", " ", "x", "0", "5", "Infinity"]) {
    expect(sizeProblem(size, bad)).toBe("Give a number from 1 to 4.");
  }
  expect(readShape(JSON.stringify({ ...shape, sizes: [size] })).sizes).toEqual([size]);
  expect(() => readShape(JSON.stringify({ ...shape, sizes: [{ ...size, max: null }] }))).toThrow("is damaged");
});
