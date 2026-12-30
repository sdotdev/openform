// CAD mode: what is done to the shape of a picked part. Each press adds a step to the part's code (steps.ts).
import type { Instance } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { useId, useState } from "react";
import { Euler, Quaternion, Vector3 } from "three";
import { useProject } from "../context";
import { filesOf, languageOf, type Mesh } from "./files";
import { addStep, type Edges, type Mode, type Plane, type Point, type Solid, type Step, stepsOf } from "./steps";
import type { Cad, CadState } from "./store";

const TOOLS = {
  cut: "Cut a hole or a shape out",
  add: "Add a shape",
  keep: "Keep only what a shape covers",
  round: "Round edges",
  bevel: "Bevel edges",
  hollow: "Hollow it",
  scale: "Scale it",
  mirror: "Mirror it",
  repeat: "Copies in a row",
  combine: "Join or cut with another piece",
} as const;
type Tool = keyof typeof TOOLS;

const select = "h-8 w-full min-w-0 rounded-lg border border-input bg-muted px-2";

/** The corners of the box around a shape, in its own directions. */
function bounds(positions: Float32Array) {
  const low: Point = [Infinity, Infinity, Infinity];
  const high: Point = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < positions.length; n++) {
    const axis = (n % 3) as 0 | 1 | 2;
    const value = positions[n] as number;
    if (value < low[axis]) low[axis] = value;
    if (value > high[axis]) high[axis] = value;
  }
  return { low, high };
}

export function CadTools({
  piece,
  meshes,
  cad,
  state,
}: {
  piece: Instance;
  meshes: Record<string, Mesh>;
  cad: Cad;
  state: CadState;
}) {
  const id = useId();
  const { opened } = useProject();
  const { project } = opened;
  const [tool, setTool] = useState<Tool>("cut");
  const [form, setForm] = useState<Solid["form"]>("cylinder");
  const [edges, setEdges] = useState<Edges>("all");
  const [plane, setPlane] = useState<Plane>("YZ");
  const [mode, setMode] = useState<Mode>("cut");
  const [other, setOther] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string>();
  const part = project.parts.find((p) => p.id === piece.part_id);
  if (!part || opened.access.mode !== "read_write") return null;
  const source = filesOf(project, part.id).source;
  const language = source && languageOf(source.cad.path);
  if (!language) {
    return (
      <p className="text-muted-foreground">
        {source
          ? "This shape came from your own file, which openform does not change. Move and turn it here, or change it in your CAD program."
          : "It has no shape to change yet."}
      </p>
    );
  }
  const mesh = meshes[part.id];
  const box = mesh ? bounds(mesh.positions) : { low: [-10, -10, 0] as Point, high: [10, 10, 10] as Point };
  const [width, depth, height] = box.high.map((v, a) => v - (box.low[a] as number)) as Point;
  const busy = state.work?.partId === part.id;
  // Other parts made by code in the same language, where they stand.
  const others = project.instances.filter((i) => {
    const file = i.part_id !== part.id && filesOf(project, i.part_id).source;
    return file && languageOf(file.cad.path) === language && i.place.state === "known";
  });

  const value = (name: string, first: number) => typed[name] ?? String(Number(first.toFixed(1)));
  const number = (name: string, first: number) => Number(value(name, first) || Number.NaN);
  const field = (name: string, label: string, first: number) => (
    <div className="grid content-end gap-1">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input
        id={`${id}-${name}`}
        type="number"
        step="any"
        className="font-mono"
        value={value(name, first)}
        onChange={(e) => setTyped({ ...typed, [name]: e.target.value })}
      />
    </div>
  );
  const choice = <T extends string>(label: string, now: T, set: (v: T) => void, all: Record<string, string>) => (
    <div className="col-span-full grid gap-1">
      <Label htmlFor={`${id}-${label}`}>{label}</Label>
      <select id={`${id}-${label}`} className={select} value={now} onChange={(e) => set(e.target.value as T)}>
        {Object.entries(all).map(([v, words]) => (
          <option key={v} value={v}>
            {words}
          </option>
        ))}
      </select>
    </div>
  );

  // A hole goes right through by itself, and an added shape stands on top.
  const through = tool === "cut";
  const solid = (): Solid => {
    const w = number("width", Math.max(2, Math.min(width, depth) / 4));
    return {
      form,
      size: [w, form === "box" ? number("depth", w) : w, number("height", through ? height + 2 : height)],
      at: [
        number("x", (box.low[0] + box.high[0]) / 2),
        number("y", (box.low[1] + box.high[1]) / 2),
        number("z", through ? box.low[2] - 1 : tool === "add" ? box.high[2] : box.low[2]),
      ],
    };
  };

  /** The other piece as this one sees it. */
  const combine = async (): Promise<Step | string> => {
    const them = others.find((i) => i.id === (other || others[0]?.id));
    if (them?.place.state !== "known" || piece.place.state !== "known") return "Both pieces need a place first.";
    const changed = (await cad.sized(them.part_id))?.changed ?? {};
    if (language === "build123d" && Object.keys(changed).length)
      return `The sizes of ${them.name} were changed, which this cannot take along yet. Ask the AI to do it.`;
    const back = new Quaternion(...piece.place.turn).invert();
    const turn = back
      .clone()
      .multiply(new Quaternion(...them.place.turn))
      .normalize();
    const at = new Vector3(...them.place.at_mm).sub(new Vector3(...piece.place.at_mm)).applyQuaternion(back);
    const degrees = (2 * Math.acos(Math.min(1, Math.abs(turn.w))) * 180) / Math.PI;
    const axis = new Vector3(turn.x, turn.y, turn.z).multiplyScalar(turn.w < 0 ? -1 : 1).normalize();
    const angles = new Euler().setFromQuaternion(turn, "XYZ");
    return {
      do: "combine",
      mode,
      name: them.name,
      code: await cad.code(them.part_id),
      sizes: changed,
      spin: { axis: axis.toArray() as Point, degrees },
      angles: [angles.x, angles.y, angles.z].map((a) => (a * 180) / Math.PI) as Point,
      at: at.toArray() as Point,
    };
  };

  const step = async (): Promise<Step | string> => {
    const bad = "Give numbers larger than 0 for the sizes.";
    switch (tool) {
      case "cut":
      case "add":
      case "keep": {
        const made = solid();
        return made.size.every((v) => v > 0) && made.at.every(Number.isFinite)
          ? { do: "solid", mode: tool, solid: made }
          : bad;
      }
      case "round":
      case "bevel": {
        const by = number("by", 1);
        return by > 0 ? { do: tool, by, edges, bottom: box.low[2], top: box.high[2] } : bad;
      }
      case "hollow": {
        const wall = number("wall", 2);
        return wall > 0 ? { do: "hollow", wall, top: box.high[2] } : bad;
      }
      case "scale": {
        const by = number("times", 2);
        return by > 0 && by <= 100 ? { do: "scale", by } : "Give a number from 0 to 100.";
      }
      case "mirror":
        return { do: "mirror", plane, keep: (typed.keep ?? "yes") === "yes" };
      case "repeat": {
        const count = number("count", 3);
        const apart: Point = [number("dx", width + 5), number("dy", 0), number("dz", 0)];
        return Number.isInteger(count) && count >= 2 && count <= 100 && apart.every(Number.isFinite)
          ? { do: "repeat", count, apart }
          : "Give 2 to 100 copies.";
      }
      case "combine":
        return combine();
    }
  };

  const apply = async () => {
    setProblem(undefined);
    try {
      const made = await step();
      if (typeof made === "string") return setProblem(made);
      cad.rewrite(part.id, addStep(await cad.code(part.id), made, language));
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  const undo = async () => {
    try {
      const { undone } = stepsOf(await cad.code(part.id));
      if (undone === undefined) return setProblem("No step was added here by hand.");
      cad.rewrite(part.id, undone);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  return (
    <form
      aria-label="Shape"
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
    >
      {choice("Shape", tool, setTool, TOOLS)}
      <div className="grid grid-cols-3 gap-2">
        {(tool === "cut" || tool === "add" || tool === "keep") && (
          <>
            {choice("Form", form, setForm, { cylinder: "Cylinder", box: "Box", sphere: "Ball" })}
            {field("width", form === "box" ? "Width" : "Diameter", Math.max(2, Math.min(width, depth) / 4))}
            {form === "box" && field("depth", "Depth", number("width", Math.max(2, Math.min(width, depth) / 4)))}
            {form !== "sphere" && field("height", "Height", through ? height + 2 : height)}
            {field("x", "At x", (box.low[0] + box.high[0]) / 2)}
            {field("y", "At y", (box.low[1] + box.high[1]) / 2)}
            {field("z", "Underside z", through ? box.low[2] - 1 : tool === "add" ? box.high[2] : box.low[2])}
          </>
        )}
        {(tool === "round" || tool === "bevel") && (
          <>
            {choice("Edges", edges, setEdges, {
              all: "All edges",
              upright: "Upright edges",
              top: "Top edges",
              bottom: "Bottom edges",
            })}
            {field("by", "By, mm", 1)}
          </>
        )}
        {tool === "hollow" && field("wall", "Wall, mm", 2)}
        {tool === "scale" && field("times", "Times", 2)}
        {tool === "mirror" && (
          <>
            {choice("Across", plane, setPlane, { YZ: "Left and right", XZ: "Front and back", XY: "Top and bottom" })}
            {choice("Keep the first one", typed.keep ?? "yes", (keep: string) => setTyped({ ...typed, keep }), {
              yes: "Yes, add the mirrored one",
              no: "No, only flip it",
            })}
          </>
        )}
        {tool === "repeat" && (
          <>
            {field("count", "Copies", 3)}
            {field("dx", "Apart x", width + 5)}
            {field("dy", "Apart y", 0)}
            {field("dz", "Apart z", 0)}
          </>
        )}
        {tool === "combine" &&
          (others.length ? (
            <>
              {choice("Do", mode, setMode, {
                cut: "Cut the other piece out",
                add: "Join the two",
                keep: "Keep only where they meet",
              })}
              {choice(
                "Other piece",
                other || (others[0]?.id ?? ""),
                setOther,
                Object.fromEntries(others.map((i) => [i.id, i.name])),
              )}
            </>
          ) : (
            <p className="col-span-full text-muted-foreground">
              It needs another placed piece that is made by {language === "build123d" ? "a script" : "part code"}.
            </p>
          ))}
      </div>
      <div className="flex flex-wrap gap-2 *:flex-1">
        <Button
          type="submit"
          size="sm"
          className="rounded-full"
          disabled={busy || (tool === "combine" && !others.length)}
        >
          Apply
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="rounded-full"
          disabled={busy}
          onClick={() => void undo()}
        >
          Undo last step
        </Button>
      </div>
      <p role="alert" className="text-status-clash empty:hidden">
        {problem}
      </p>
    </form>
  );
}
