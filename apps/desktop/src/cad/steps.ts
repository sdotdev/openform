// What is done to a shape by hand in CAD mode, written as a step at the end of the part's own code. So the AI reads
// and changes the same thing, and taking the last step out undoes it.
import type { Language } from "./build";

export type Point = [number, number, number];

export interface Solid {
  form: "box" | "cylinder" | "sphere";
  /** Width, depth and height. A cylinder and a sphere go by the width as their diameter. */
  size: Point;
  /** The middle of its underside. */
  at: Point;
}

export type Edges = "all" | "upright" | "top" | "bottom";
export type Mode = "add" | "cut" | "keep";
export type Plane = "YZ" | "XZ" | "XY";

export type Step =
  | { do: "solid"; mode: Mode; solid: Solid }
  | { do: "round" | "bevel"; by: number; edges: Edges; bottom: number; top: number }
  | { do: "hollow"; wall: number; top: number }
  | { do: "scale"; by: number }
  | { do: "mirror"; plane: Plane; keep: boolean }
  | { do: "repeat"; count: number; apart: Point }
  /** Another part's shape, where it stands as seen from this one. */
  | {
      do: "combine";
      mode: Mode;
      name: string;
      code: string;
      sizes: Record<string, number>;
      /** Axis and angle in degrees, for part code. */
      spin: { axis: Point; degrees: number };
      /** Turns about x, y and z in degrees, one after the other, for build123d. */
      angles: Point;
      at: Point;
    };

const MARK = "openform step:";
const n = (value: number) => Number(value.toFixed(4)) + 0;
const list = (values: readonly number[]) => values.map(n).join(", ");

const MODE_WORDS = { add: "Add", cut: "Cut out", keep: "Keep only where it meets" } as const;
const EDGE_WORDS = { all: "all edges", upright: "the upright edges", top: "the top edges", bottom: "the bottom edges" };

export function stepWords(step: Step): string {
  switch (step.do) {
    case "solid":
      return `${MODE_WORDS[step.mode]} a ${step.solid.form}`;
    case "round":
    case "bevel":
      return `${step.do === "round" ? "Round" : "Bevel"} ${EDGE_WORDS[step.edges]} by ${n(step.by)} mm`;
    case "hollow":
      return `Hollow it, with ${n(step.wall)} mm walls and an open top`;
    case "scale":
      return `Scale by ${n(step.by)}`;
    case "mirror":
      return step.keep ? "Add a mirrored copy" : "Mirror it";
    case "repeat":
      return `${step.count} in a row`;
    case "combine":
      // A name may hold a line break, which would end the comment.
      return `${MODE_WORDS[step.mode]} ${step.name.replace(/\s+/g, " ")}`;
  }
}

// --- part code (JavaScript) ---

const jsSolid = ({ form, size: [w, d, h], at: [x, y, z] }: Solid) =>
  form === "box"
    ? `cad.makeBaseBox(${list([w, d, h])}).translate([${list([x, y, z])}])`
    : form === "cylinder"
      ? `cad.makeCylinder(${n(w / 2)}, ${n(h)}, [${list([x, y, z])}])`
      : `cad.makeSphere(${n(w / 2)}).translate([${list([x, y, z + w / 2])}])`;

const JOIN = { add: "fuse", cut: "cut", keep: "intersect" } as const;

function js(step: Step): string {
  // `first` changes the first body only, else every body is changed.
  let first = false;
  let before = "";
  let change: string;
  switch (step.do) {
    case "solid":
      first = step.mode === "add";
      change = `shape.${JOIN[step.mode]}(${jsSolid(step.solid)})`;
      break;
    case "round":
    case "bevel": {
      const find = {
        all: "",
        upright: `, (e) => e.inDirection("Z")`,
        top: `, (e) => e.inPlane("XY", ${n(step.top)})`,
        bottom: `, (e) => e.inPlane("XY", ${n(step.bottom)})`,
      }[step.edges];
      change = `shape.${step.do === "round" ? "fillet" : "chamfer"}(${n(step.by)}${find})`;
      break;
    }
    case "hollow":
      first = true;
      change = `shape.shell(${n(step.wall)}, (f) => f.inPlane("XY", ${n(step.top)}))`;
      break;
    case "scale":
      change = `shape.scale(${n(step.by)})`;
      break;
    case "mirror":
      change = step.keep ? `shape.clone().fuse(shape.mirror("${step.plane}"))` : `shape.mirror("${step.plane}")`;
      break;
    case "repeat":
      change = `Array.from({ length: ${step.count - 1} }, (_, i) => i + 1).reduce(
        (all, i) => all.fuse(shape.clone().translate([${step.apart.map((v) => `i * ${n(v)}`).join(", ")}])),
        shape.clone(),
      )`;
      break;
    case "combine": {
      first = step.mode === "add";
      const { axis, degrees } = step.spin;
      const turned = Math.abs(degrees) < 0.001 ? "" : `.rotate(${n(degrees)}, [0, 0, 0], [${list(axis)}])`;
      // Its code has names of its own, which stay inside this function.
      before = `  const otherPart = (cad) => {
${step.code.replace(/^/gm, "    ")}
    const given = typeof sizes === "undefined" ? {} : sizes;
    const values = Object.fromEntries(Object.entries(given).map(([id, size]) => [id, size.value]));
    const made = main(cad, { ...values, ...${JSON.stringify(step.sizes)} });
    // All of its bodies go along.
    const bodies = (Array.isArray(made) ? made : [made]).map((one) => one.shape ?? one);
    return bodies.reduce((all, body) => all.fuse(body));
  };
`;
      change = `shape.${JOIN[step.mode]}(otherPart(cad)${turned}.translate([${list(step.at)}]))`;
      break;
    }
  }
  return `// ${MARK} ${stepWords(step)}
{
  const before = main;
${before}  main = (cad, sizes) => {
    const made = before(cad, sizes);
    return (Array.isArray(made) ? made : [made]).map((one, at) => {
      const shape = one.shape ?? one;
      const next = ${first ? "at > 0 ? shape : " : ""}${change};
      return one.shape ? { ...one, shape: next } : next;
    });
  };
}
`;
}

// --- build123d (Python) ---

const pySolid = ({ form, size: [w, d, h], at: [x, y, z] }: Solid) =>
  form === "box"
    ? `_b.Pos(${list([x, y, z + h / 2])}) * _b.Box(${list([w, d, h])})`
    : form === "cylinder"
      ? `_b.Pos(${list([x, y, z + h / 2])}) * _b.Cylinder(${list([w / 2, h])})`
      : `_b.Pos(${list([x, y, z + w / 2])}) * _b.Sphere(${n(w / 2)})`;

const SIGN = { add: "+", cut: "-", keep: "&" } as const;

function py(step: Step): string {
  const lines = (() => {
    switch (step.do) {
      case "solid":
        return [`part = part ${SIGN[step.mode]} ${pySolid(step.solid)}`];
      case "round":
      case "bevel": {
        const edges = {
          all: "part.edges()",
          upright: "part.edges().filter_by(_b.Axis.Z)",
          top: "part.edges().group_by(_b.Axis.Z)[-1]",
          bottom: "part.edges().group_by(_b.Axis.Z)[0]",
        }[step.edges];
        return [`part = _b.${step.do === "round" ? "fillet" : "chamfer"}(${edges}, ${n(step.by)})`];
      }
      case "hollow":
        return [`part = _b.offset(part, amount=-${n(step.wall)}, openings=part.faces().sort_by(_b.Axis.Z)[-1])`];
      case "scale":
        return [`part = _b.scale(part, by=${n(step.by)})`];
      case "mirror": {
        const mirrored = `_b.mirror(part, about=_b.Plane.${step.plane})`;
        return [`part = ${step.keep ? "part + " : ""}${mirrored}`];
      }
      case "repeat":
        return [
          "_one = part",
          `for _i in range(1, ${step.count}):`,
          `    part = part + _b.Pos(${step.apart.map((v) => `_i * ${n(v)}`).join(", ")}) * _one`,
        ];
      case "combine":
        return [
          "_other = {}",
          `exec(${JSON.stringify(step.code)}, _other)`,
          `_shape = getattr(_other["part"], "part", _other["part"])`,
          // `part` may be a list or a dict of bodies, which all go along.
          "if isinstance(_shape, (list, tuple, dict)):",
          "    _bodies = list(_shape.values() if isinstance(_shape, dict) else _shape)",
          "    _shape = _b.Compound(children=[getattr(_body, 'part', _body) for _body in _bodies])",
          `part = part ${SIGN[step.mode]} _b.Location((${list(step.at)}), (${list(step.angles)})) * _shape`,
        ];
    }
  })();
  return [
    `# ${MARK} ${stepWords(step)}`,
    "import build123d as _b",
    // A builder holds its solid in `.part`.
    `part = getattr(part, "part", part)`,
    ...lines,
    "",
  ].join("\n");
}

export const addStep = (code: string, step: Step, language: Language) =>
  `${code.replace(/\s*$/, "")}\n\n${language === "part code" ? js(step) : py(step)}`;

/** The steps that were added by hand, and the code without the last one. */
export function stepsOf(code: string): { words: string[]; undone: string | undefined } {
  // Only at the start of a line: the code of a combined part is indented, or held in a text.
  const own = [...code.matchAll(new RegExp(`^(?://|#) ${MARK} (.*)$`, "gm"))];
  const last = own.at(-1);
  return {
    words: own.map((m) => m[1] as string),
    undone: last && `${code.slice(0, last.index).replace(/\s*$/, "")}\n`,
  };
}
