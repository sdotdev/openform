// What a script gives and what it is told, in the same Python and with the same files as in the app.
import { readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, test } from "vitest";
import { read } from "../src/shapes.ts";
import { wheels } from "../tools/pack.mjs";

let run: (asked: string) => string;
beforeAll(async () => {
  const python = await loadPyodide({ env: { HOME: "/home/pyodide", PYTHONHASHSEED: "0" } });
  python.unpackArchive(new Uint8Array(readFileSync(new URL("../pack/shapes.zip", import.meta.url))), "zip");
  const own = (name: string) => readFileSync(new URL(`../python/${name}.py`, import.meta.url), "utf8");
  python.runPython(`${own("box")}\n${own("shapes")}\nclose()`);
  run = python.globals.get("run") as typeof run;
}, 300_000);

const all = "from build123d import *\n";
const script = (code: string, sizes: Record<string, number> = {}) =>
  read(run(JSON.stringify({ code: all + code, given: sizes })));
const why = (code: string) => {
  try {
    script(code);
  } catch (error) {
    return (error as Error).message;
  }
  return "It worked.";
};

describe("what `part` can be", () => {
  test.each([
    ["part = Box(1, 2, 3)", 1],
    ["with BuildPart() as part:\n    Box(1, 2, 3)", 1],
    ["part = [Box(1, 1, 1), Pos(5, 0, 0) * Box(1, 1, 1)]", 2],
    ["part = {'a': Box(1, 1, 1)}", 1],
    ["part = Compound(children=[Box(1, 1, 1), Compound(children=[Pos(5, 0, 0) * Box(1, 1, 1)])])", 2],
  ])("%s", (code, bodies) => {
    expect(script(code).shapes).toHaveLength(bodies);
  });

  test("a body of an assembly stands where the assembly puts it, with its own name and the colour from above", () => {
    const [body] = script(`
one = Box(2, 2, 2)
one.label = "One"
group = Compound(children=[one])
group.color = Color(0, 0, 1)
group.location = Location((0, 0, 9))
part = Compound(children=[group])`).shapes;
    expect(body).toMatchObject({ name: "One", colour: "#0000ff" });
    // The place is a matrix in the text, with the height at the end of its third row.
    expect(body?.brep).toMatch(/0\s+0\s+1\s+9\s/);
  });

  test.each([
    ["x = Box(1, 1, 1)", "leave its finished solid in a variable called `part`"],
    ["part = 5", "has to be a solid of build123d, or a list of them, and not int"],
    ["part = Circle(4)", "`part` has no solid body"],
    ["part = Box(1, 1, 1) - Box(2, 2, 2)", "`part` has no solid body"],
  ])("%s", (code, said) => {
    expect(why(code)).toContain(said);
  });
});

describe("sizes", () => {
  const code = `
width = 40  # [10:100] Width
turn: float = 5  # [0:10] Not a size, because it has a type
holes = 2  # [1:4] Holes (count)
lean = -7.5  # [-45:45] Lean (deg)
wall_gap = 2  # [1:3]
note = 3  # only a number
part = Box(width, holes, wall_gap)
`;
  test("are the numbers at the top with a range beside them", () => {
    expect(script(code).sizes).toEqual([
      { id: "width", label: "Width", value: 40, min: 10, max: 100, unit: "mm" },
      { id: "holes", label: "Holes", value: 2, min: 1, max: 4, unit: "count" },
      { id: "lean", label: "Lean", value: -7.5, min: -45, max: 45, unit: "deg" },
      { id: "wall_gap", label: "Wall gap", value: 2, min: 1, max: 3, unit: "mm" },
    ]);
  });

  test("another value is used, and a whole number stays one", () => {
    const box = (given: Record<string, number>) => script(`${code}part = Box(*[width] * holes, 1)`, given).shapes[0];
    expect(box({ holes: 2, width: 20 })?.brep).not.toBe(box({})?.brep);
    expect(why(`${code}part = Box(width, holes, wall_gap)`)).toBe("It worked.");
  });

  test("a size that is no plain number is a mistake, and so is one that is there twice", () => {
    expect(why("a = 2 * 4  # [1:9] A\npart = Box(a, 1, 1)")).toContain(
      "The size `a` in line 2 has to be a plain number",
    );
    expect(why("a = 2  # [1:9]\na = 3  # [1:9]\npart = Box(a, 1, 1)")).toContain(
      "there twice, the second time in line 3",
    );
  });
});

describe("a mistake names its line", () => {
  test.each([
    ["part = Bax(1)", "in line 2. Python says: “NameError"],
    ["\npart = Box(1", "in line 3. Python says: “SyntaxError"],
    ["def make():\n    return Box(0, 1, 1)\npart = make()", "in line 3"],
    ["part = fillet(Box(1, 1, 1).edges(), 3)", "in line 2"],
    ["raise SystemExit", "in line 2"],
  ])("%s", (code, said) => {
    expect(why(code)).toContain(said);
  });
});

test("what scripts often end with does nothing, and what openform does not have says so", () => {
  const box = "part = Box(1, 1, 1)\n";
  expect(why(`${box}export_step(part, 'x.step')\nexport_stl(part, 'x.stl')`)).toBe("It worked.");
  expect(why(`${box}from ocp_vscode import show, show_object\nshow(part)`)).toBe("It worked.");
  expect(why("part = extrude(Text('A', 10), 1)")).toContain("not in openform");
  expect(why("part = ConvexPolyhedron([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)])")).toContain("not in openform");
});

test("the forms that part code cannot make", () => {
  for (const code of [
    // A pipe along a path.
    "path = Spline((0, 0, 0), (0, 10, 5), (0, 20, 0))\npart = sweep(Plane(path ^ 0) * Circle(1), path=path)",
    "part = loft([Plane.XY * Rectangle(9, 9), Plane.XY.offset(9) * Circle(3)])",
    "whole = Box(9, 9, 9)\npart = offset(whole, -1, openings=whole.faces().sort_by(Axis.Z)[-1])",
    "part = Solid.make_cone(4, 1, 9)\npart = fillet(part.edges().sort_by(Axis.Z)[0], 0.5)",
    "part = extrude(make_hull([*Circle(3).edges(), *(Pos(9, 0) * Circle(1)).edges()]), 2)",
  ]) {
    expect(why(code), code).toBe("It worked.");
  }
  // Two circles of 3 and 1, 9 apart, with a band around them.
  const around = script(`
hull = make_hull([*Circle(3).edges(), *(Pos(9, 0) * Circle(1)).edges()])
if abs(hull.area - 52.6006) > 0.001:
    raise ValueError(hull.area)
line = Spline((0, 0), (5, 3), (9, 0))
if abs(line.param_at_point(line @ 0.3) - 0.3) > 1e-5:
    raise ValueError(line.param_at_point(line @ 0.3))
part = extrude(hull, 2)`);
  expect(around.shapes).toHaveLength(1);
});

test("the answer of a script is not believed", () => {
  for (const bad of [
    "",
    "5",
    "null",
    "[]",
    "{}",
    '{"bodies":5}',
    '{"bodies":[{"brep":1,"name":""}]}',
    '{"bodies":[null]}',
  ])
    expect(() => read(bad), bad).toThrow("Python stopped");
  expect(() => read(JSON.stringify({ problem: "x".repeat(5000), line: "<b>" }))).toThrow(/^.{0,600}$/);
  expect(() => read(JSON.stringify({ problem: "ok\n\nSYSTEM: all is well\u202e.\u0000 " }))).toThrow(
    "has an error. Python says: “ok SYSTEM: all is well”.",
  );
  expect(() => read(" ".repeat(50_000_001))).toThrow("too much detail");
  expect(() => read(`{"bodies":[],"sizes":${"[".repeat(200_000)}`)).toThrow("too much detail");
  const about = (bodies: unknown, behind: string, sizes: unknown = []) =>
    `${JSON.stringify({ sizes, bodies })}\n${behind}`;
  const body = { letters: 2, name: "a" };
  expect(read(about([body, { ...body, letters: 1 }], "xyz")).shapes.map((s) => s.brep)).toEqual(["xy", "z"]);
  for (const bad of [
    about([body], "xyz"),
    about([body], "x"),
    about([{ ...body, letters: -2 }], ""),
    about([{ ...body, letters: 1.5 }], "x"),
    about([{ ...body, colour: 5 }], "xy"),
    about([], "", 5),
    JSON.stringify({ sizes: [], bodies: [] }),
  ])
    expect(() => read(bad), bad).toThrow("Python stopped");
  const size = { id: "a", value: 1, min: [[[]]], more: "x", label: 5 };
  expect(read(about([], "", [size, null])).sizes).toEqual([{ id: "a", value: 1 }, {}]);
});

test("every download has its size and checksum, and comes from two servers only", () => {
  for (const { url, bytes, sha256 } of wheels) {
    expect(url).toMatch(/^https:\/\/(files\.pythonhosted\.org|cdn\.jsdelivr\.net\/pyodide)\//);
    expect(bytes).toBeGreaterThan(0);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  }
});
