// CAD mode, laid out as CAD programs are: tools in a bar above the model, the pieces and the steps of the picked
// one in a list at its left, and a small box for the tool in use at its right. Each tool adds a step to the part's
// code (steps.ts).

import type { Instance } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import {
  Blend as BlendIcon,
  Box as BoxIcon,
  Check as CheckIcon,
  CircleDot as CircleDotIcon,
  FlipHorizontal2 as FlipHorizontal2Icon,
  Grip as GripIcon,
  Move as MoveIcon,
  Rotate3d as Rotate3dIcon,
  Ruler as RulerIcon,
  Scale3d as Scale3dIcon,
  SquareRoundCorner as SquareRoundCornerIcon,
  SquaresExclude as SquaresExcludeIcon,
  SquaresIntersect as SquaresIntersectIcon,
  SquaresUnite as SquaresUniteIcon,
  Squircle as SquircleIcon,
  Undo as Undo2Icon,
  X as XIcon,
} from "@openform/ui/icons";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Euler, Quaternion, Vector3 } from "three";
import { useProject } from "../context";
import { useCad, useCadState } from "./context";
import { Sizes } from "./FromCode";
import { filesOf, languageOf, type Mesh } from "./files";
import { NewShape } from "./NewShape";
import { addStep, type Edges, type Mode, type Plane, type Point, type Solid, type Step, stepsOf } from "./steps";
import { ToolButton } from "./ToolButton";

/** The tools that change the shape of the picked part, in the groups of the bar. */
const GROUPS = [
  [
    ["cut", "Hole", CircleDotIcon],
    ["add", "Add", SquaresUniteIcon],
    ["keep", "Intersect", SquaresIntersectIcon],
    ["combine", "Combine", SquaresExcludeIcon],
  ],
  [
    ["round", "Fillet", SquareRoundCornerIcon],
    ["bevel", "Chamfer", BlendIcon],
    ["hollow", "Shell", SquircleIcon],
  ],
  [
    ["mirror", "Mirror", FlipHorizontal2Icon],
    ["repeat", "Pattern", GripIcon],
    ["scale", "Scale", Scale3dIcon],
    ["sizes", "Sizes", RulerIcon],
  ],
] as const;
export type Tool = (typeof GROUPS)[number][number][0];
export type Hand = "translate" | "rotate";

const TITLES: Record<Tool, string> = {
  cut: "Hole or cut",
  add: "Add a shape",
  keep: "Intersect with a shape",
  combine: "Combine pieces",
  round: "Fillet (round edges)",
  bevel: "Chamfer (bevel edges)",
  hollow: "Shell (hollow it)",
  mirror: "Mirror",
  repeat: "Pattern (copies in a row)",
  scale: "Scale",
  sizes: "Sizes",
};

const Group = ({ name, children }: { name: string; children: ReactNode }) => (
  <fieldset className="flex items-center gap-px border-border border-l pl-0.5 first:border-l-0 first:pl-0">
    <legend className="sr-only">{name}</legend>
    {children}
  </fieldset>
);

export function CadBar({
  picked,
  tool,
  setTool,
  hand,
  setHand,
}: {
  picked: boolean;
  tool: Tool | undefined;
  setTool: (tool: Tool | undefined) => void;
  hand: Hand | undefined;
  setHand: (hand: Hand | undefined) => void;
}) {
  const why = "Pick a piece first";
  return (
    <div role="toolbar" aria-label="CAD tools" className="flex flex-wrap items-center gap-0.5 rounded-2xl bg-card p-1">
      <Group name="Create">
        <NewShape />
      </Group>
      <Group name="Move">
        {(
          [
            ["translate", "Move", MoveIcon],
            ["rotate", "Turn", Rotate3dIcon],
          ] as const
        ).map(([id, name, icon]) => (
          <ToolButton
            key={id}
            name={name}
            icon={icon}
            on={hand === id}
            off={!picked}
            why={why}
            press={() => setHand(hand === id ? undefined : id)}
          />
        ))}
      </Group>
      {GROUPS.map((group, at) => (
        <Group key={group[0][0]} name={["Combine", "Modify", "Change"][at] ?? ""}>
          {group.map(([id, name, icon]) => (
            <ToolButton
              key={id}
              name={name}
              icon={icon}
              on={tool === id}
              off={!picked}
              why={why}
              press={() => setTool(tool === id ? undefined : id)}
            />
          ))}
        </Group>
      ))}
    </div>
  );
}

/** The pieces, and under the picked one the steps that made its shape, the last of which can be taken back. */
export function CadBrowser({
  pieces,
  picked,
  pick,
}: {
  pieces: readonly Instance[];
  picked: Instance | undefined;
  pick: (id: string | undefined) => void;
}) {
  const { opened } = useProject();
  const { project } = opened;
  const cad = useCad();
  const state = useCadState(cad);
  const [steps, setSteps] = useState<string[]>([]);
  const source = picked && filesOf(project, picked.part_id).source;
  const partId = source && languageOf(source.cad.path) ? picked?.part_id : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version of the code is read again.
  useEffect(() => {
    setSteps([]);
    if (!cad || !partId) return;
    let current = true;
    void cad.code(partId).then(
      (code) => current && setSteps(stepsOf(code).words),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [cad, partId, source?.cad.sha256]);
  if (!pieces.length) return null;
  const undo = async () => {
    if (!cad || !partId) return;
    const { undone } = stepsOf(await cad.code(partId));
    if (undone !== undefined) cad.rewrite(partId, undone);
  };
  return (
    <nav
      aria-label="Browser"
      className="pointer-events-auto max-h-[60cqh] w-44 overflow-auto rounded-2xl bg-card p-1 text-xs"
    >
      <ul>
        {pieces.map((piece) => (
          <li key={piece.id}>
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-1.5 rounded-lg aria-pressed:bg-muted"
              aria-pressed={piece.id === picked?.id}
              onClick={() => pick(piece.id === picked?.id ? undefined : piece.id)}
            >
              <BoxIcon aria-hidden />
              <span className="truncate">{piece.name}</span>
            </Button>
            {piece.id === picked?.id && steps.length > 0 && (
              <ol aria-label={`Steps of ${piece.name}`} className="mb-1 ml-3 border-border border-l pl-2">
                {steps.map((words, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two steps can read the same.
                  <li key={at} className="flex items-start gap-1 py-0.5 text-muted-foreground">
                    <span className="min-w-0 flex-1">{words}</span>
                    {at === steps.length - 1 && opened.access.mode === "read_write" && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="size-5 rounded-md"
                        aria-label="Undo last step"
                        title="Undo last step"
                        disabled={state?.work?.partId === partId}
                        onClick={() => void undo()}
                      >
                        <Undo2Icon aria-hidden />
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

const select = "h-8 w-full min-w-0";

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

/** The box of the tool in use: what it asks for, then OK or cancel. */
export function CadDialog({
  piece,
  meshes,
  tool,
  close,
}: {
  piece: Instance;
  meshes: Record<string, Mesh>;
  tool: Tool;
  close: () => void;
}) {
  const cad = useCad();
  const state = useCadState(cad);
  const id = useId();
  const { opened } = useProject();
  const { project } = opened;
  const [form, setForm] = useState<Solid["form"]>("cylinder");
  const [edges, setEdges] = useState<Edges>("all");
  const [plane, setPlane] = useState<Plane>("YZ");
  const [mode, setMode] = useState<Mode>("cut");
  const [other, setOther] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string>();
  const part = project.parts.find((p) => p.id === piece.part_id);
  if (!part || !cad || !state || opened.access.mode !== "read_write") return null;
  const source = filesOf(project, part.id).source;
  const language = source && languageOf(source.cad.path);
  const shape = state.shapes[part.id];
  const sizes = language && shape?.read === "done" ? (shape.shape.sizes ?? []) : [];
  const news = state.news?.about === part.id ? state.news : undefined;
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
    <div className="grid grid-cols-[1fr_6rem] items-center gap-2">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input
        id={`${id}-${name}`}
        type="number"
        step="any"
        className="h-7 rounded-md bg-muted font-mono"
        value={value(name, first)}
        onChange={(e) => setTyped({ ...typed, [name]: e.target.value })}
      />
    </div>
  );
  const choice = <T extends string>(label: string, now: T, set: (v: T) => void, all: Record<string, string>) => (
    <div className="grid grid-cols-[1fr_6rem] items-center gap-2">
      <Label htmlFor={`${id}-${label}`}>{label}</Label>
      <Choose id={`${id}-${label}`} className={select} value={now} onChange={(e) => set(e.target.value as T)}>
        {Object.entries(all).map(([v, words]) => (
          <option key={v} value={v}>
            {words}
          </option>
        ))}
      </Choose>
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
      case "sizes":
        return "Its sizes change as they are typed.";
    }
  };

  const apply = async () => {
    setProblem(undefined);
    if (!language || tool === "sizes") return close();
    try {
      const made = await step();
      if (typeof made === "string") return setProblem(made);
      cad.rewrite(part.id, addStep(await cad.code(part.id), made, language));
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  return (
    <form
      aria-label={TITLES[tool]}
      className="pointer-events-auto mr-10 grid w-60 gap-2 rounded-2xl bg-card p-3 text-xs shadow-lg"
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <h2 className="font-medium text-sm">{TITLES[tool]}</h2>
      {!language ? (
        <p className="text-muted-foreground">
          {source
            ? "This shape came from your own file, which openform does not change. Move and turn it here, or change it in your CAD program."
            : "It has no shape to change yet."}
        </p>
      ) : tool === "sizes" ? (
        <Sizes part={part} sizes={sizes} cad={cad} state={state} readOnly={false} />
      ) : (
        <div className="grid gap-1.5">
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
              {choice("Across", plane, setPlane, { YZ: "Left, right", XZ: "Front, back", XY: "Top, bottom" })}
              {choice("Keep original", typed.keep ?? "yes", (keep: string) => setTyped({ ...typed, keep }), {
                yes: "Yes",
                no: "No",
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
                {choice("Operation", mode, setMode, {
                  add: "Join",
                  cut: "Cut",
                  keep: "Intersect",
                })}
                {choice(
                  "With",
                  other || (others[0]?.id ?? ""),
                  setOther,
                  Object.fromEntries(others.map((i) => [i.id, i.name])),
                )}
              </>
            ) : (
              <p className="text-muted-foreground">
                It needs another placed piece that is made by {language === "build123d" ? "a script" : "part code"}.
              </p>
            ))}
        </div>
      )}
      {news && !news.good && <p className="text-status-clash">{news.text}</p>}
      <p role="alert" className="text-status-clash empty:hidden">
        {problem}
      </p>
      <p role="status" className="text-muted-foreground empty:hidden">
        {state.work?.partId === part.id && "Making the shape…"}
      </p>
      <div className="flex justify-end gap-1.5">
        <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={close}>
          <XIcon aria-hidden />
          {tool === "sizes" || !language ? "Close" : "Cancel"}
        </Button>
        {language && tool !== "sizes" && (
          <Button
            type="submit"
            size="sm"
            className="rounded-full"
            disabled={busy || (tool === "combine" && !others.length)}
          >
            <CheckIcon aria-hidden />
            OK
          </Button>
        )}
      </div>
    </form>
  );
}
