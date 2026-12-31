// The breadboard as far as one step, in 3D that the user can spin: what is in, and what goes in now, moving.
import type { GuideStep, Project } from "@openform/contracts";
import { Button } from "@openform/ui";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Group, type Vector3 } from "three";
import { visible } from "../../sessions/visible";
import { KNOWN } from "../../wiring/colours";
import { holeName, jumperHole, layout, stands } from "./breadboard";
import { board, breadboard, holeAt, jumper, partModel } from "./models";
import { colour, type Stage, stage, tag } from "./stage3d";

export function BreadboardPicture({
  project,
  steps,
  at,
}: {
  project: Project;
  steps: readonly GuideStep[];
  at: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<Stage>(undefined);
  const [failed, setFailed] = useState(false);
  const { placed, columns } = layout(project, steps);
  const tried = steps.slice(0, at + 1).filter((s) => s.step.breadboard);
  const now = steps[at]?.step;
  const inPieces = new Set<string>(tried.flatMap((s) => s.step.pieces ?? []));
  const newPieces = new Set<string>(now?.pieces ?? []);
  const newWires = new Set<string>(now?.wires ?? []);
  const wires = [...new Set(tried.flatMap((s) => s.step.wires ?? []))].flatMap(
    (id) => project.wires.find((w) => w.id === id) ?? [],
  );

  // Boards too wide for the breadboard stand behind it.
  const boards = [...new Set(wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]))].flatMap((id) => {
    const instance = project.instances.find((i) => i.id === id);
    const part = project.parts.find((p) => p.id === instance?.part_id);
    return instance && part && stands(part) ? [{ instance, part }] : [];
  });

  // Which hole or pin each end of each wire goes into.
  const taken = new Set(placed.flatMap((p) => p.pins.map((h) => `${h.column}:${h.row}`)));
  const end = (instance: string, pin: string) => {
    const standing = boards.find((b) => b.instance.id === instance);
    if (standing) {
      const found = standing.part.pins.find((p) => p.id === pin);
      return found && { board: instance, pin, name: found.label };
    }
    const hole = placed.find((p) => p.instance.id === instance)?.pins.find((p) => p.pin.id === pin);
    if (!hole) return undefined;
    const into = jumperHole(hole, taken);
    return { hole: into, pin, name: holeName(into) };
  };
  const jumpers = wires.flatMap((wire) => {
    const from = end(wire.from.instance_id, wire.from.pin_id);
    const to = end(wire.to.instance_id, wire.to.pin_id);
    return from && to ? [{ wire, from, to }] : [];
  });
  const goingIn = placed.filter((p) => newPieces.has(p.instance.id));
  const said = [
    ...goingIn.map(
      (p) =>
        `${visible(p.instance.name)} into ${p.pins.map((h) => `${visible(h.pin.label)} ${holeName(h)}`).join(", ")}`,
    ),
    ...jumpers
      .filter((j) => newWires.has(j.wire.id))
      .map((j) => `${j.wire.colour ?? ""} jumper from ${visible(j.from.name)} to ${visible(j.to.name)}`),
  ];

  const label = `On the breadboard: ${said.join(". ") || "as built so far"}.`;
  // Everything the picture shows, so that it is made again only when that changes.
  const key = JSON.stringify([
    columns,
    placed.filter((p) => inPieces.has(p.instance.id)).map((p) => [p.instance.id, p.pins.map(holeName)]),
    jumpers.map((j) => [j.wire.id, j.wire.colour, j.from.name, j.to.name]),
    [...newPieces],
    [...newWires],
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for what is drawn.
  useEffect(() => {
    if (!canvas.current) return;
    const things = new Group();
    things.add(breadboard(columns));
    const moving: ((share: number) => void)[] = [];
    const behind = boards.map((b, i) => {
      // To the left of the breadboard, side by side, as the stage is wider than it is high.
      const made = board(b.part, visible(b.instance.name), -18 - i * 31, 13);
      things.add(made.group);
      return { id: b.instance.id, ...made };
    });
    for (const p of placed) {
      if (!inPieces.has(p.instance.id)) continue;
      const made = partModel(
        p.part,
        p.pins.map((h) => ({ id: h.pin.id, at: holeAt(h) })),
      );
      things.add(made);
      // From above, into its holes.
      if (newPieces.has(p.instance.id)) moving.push((share) => made.position.setY(5 * (1 - share) ** 2));
    }
    const where = (e: (typeof jumpers)[number]["from"]): Vector3 | undefined =>
      e.hole ? holeAt(e.hole) : behind.find((b) => b.id === e.board)?.pin.get(e.pin);
    for (const { wire, from, to } of jumpers) {
      const [a, b] = [where(from), where(to)];
      if (!a || !b) continue;
      const word = wire.colour?.trim().toLowerCase() ?? "";
      const made = jumper(a, b, colour((Object.hasOwn(KNOWN, word) && KNOWN[word]) || "blue"));
      things.add(made.group);
      if (!newWires.has(wire.id)) continue;
      moving.push(made.grow);
      // Where the new ones go, named.
      for (const [e, point] of [
        [from, a],
        [to, b],
      ] as const) {
        const name = tag(visible(e.name), 2.2);
        name.position.set(point.x, point.y + 2.4, point.z);
        things.add(name);
      }
    }
    try {
      shown.current = stage(canvas.current, things, (seconds) => {
        // In over half of each turn, and then held.
        const share = Math.min(1, (seconds % 2.8) / 1.5);
        for (const move of moving) move(share);
      });
    } catch {
      setFailed(true);
      return;
    }
    return () => shown.current?.dispose();
  }, [key]);

  if (failed) return <p className="rounded-2xl bg-muted/50 p-6 text-center text-lg">{label}</p>;
  return (
    <div className="relative min-h-72 flex-1 overflow-hidden rounded-2xl bg-muted/50">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
      />
      <p aria-hidden="true" className="pointer-events-none absolute bottom-2 left-3 text-muted-foreground text-sm">
        Drag to spin
      </p>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Reset the view"
        className="absolute right-2 bottom-1"
        onClick={() => shown.current?.reset()}
      >
        <RotateCcw aria-hidden />
      </Button>
    </div>
  );
}
