// The breadboard as far as one step, in 3D that the user can spin: what is in, and what goes in now, moving.
import type { GuideStep, Project } from "@openform/contracts";
import { Button } from "@openform/ui";
import { RotateCcw } from "@openform/ui/icons";
import { useEffect, useRef, useState } from "react";
import { Box3, Group, LineCurve3, Mesh, MeshBasicMaterial, TorusGeometry, TubeGeometry, Vector3 } from "three";
import { visible } from "../../sessions/visible";
import { KNOWN } from "../../wiring/colours";
import { holeName, jumperHole, layout, stands } from "./breadboard";
import { board, breadboard, holeAt, jumper, partModel } from "./models";
import { colour, type Stage, stage, tag } from "./stage3d";

interface Named {
  words: string;
  point: Vector3;
  /** The row of names it stands in. */
  z: number;
}

/** Rings each hole or pin, and leads from it to its name, the names side by side. */
function name(things: Group, frame: Box3, names: Named[]) {
  const paint = new MeshBasicMaterial({ color: colour("orange"), depthTest: false });
  const add = (geometry: TorusGeometry | TubeGeometry) => {
    const made = new Mesh(geometry, paint);
    made.renderOrder = 9;
    things.add(made);
    return made;
  };
  const taken = new Map<number, number>();
  for (const { words, point, z } of [...names].sort((a, b) => a.point.x - b.point.x)) {
    const label = tag(words, 2);
    const x = Math.max(point.x, (taken.get(z) ?? -Infinity) + label.scale.x / 2);
    taken.set(z, x + label.scale.x / 2 + 0.3);
    label.position.set(x, 1, z);
    things.add(label);
    add(new TorusGeometry(0.55, 0.12, 8, 24).rotateX(Math.PI / 2)).position.copy(point);
    add(new TubeGeometry(new LineCurve3(point, label.position), 1, 0.07, 6));
    frame.expandByPoint(new Vector3(x - label.scale.x / 2, 0, z));
    frame.expandByPoint(new Vector3(x + label.scale.x / 2, 2, z));
  }
}

export function BreadboardPicture({
  project,
  steps,
  at,
  apart = false,
}: {
  project: Project;
  steps: readonly GuideStep[];
  at: number;
  /** The step takes it all to pieces again: the wires come out, then the parts. */
  apart?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<Stage>(undefined);
  const [failed, setFailed] = useState(false);
  const { placed, columns } = layout(project, steps);
  const tried = steps.slice(0, at + 1).filter((s) => s.step.breadboard);
  const now = steps[at]?.step;
  const inPieces = new Set<string>(tried.flatMap((s) => s.step.pieces ?? []));
  const newPieces = new Set<string>(apart ? [] : now?.pieces);
  const newWires = new Set<string>(apart ? [] : now?.wires);
  const wires = [...new Set(tried.flatMap((s) => s.step.wires ?? []))].flatMap(
    (id) => project.wires.find((w) => w.id === id) ?? [],
  );

  // Boards too wide for the breadboard stand behind it. All the tutorial's, so that each keeps its place.
  const every = steps.filter((s) => s.step.breadboard).flatMap((s) => s.step.wires ?? []);
  const boards = [...new Set(every)].flatMap((wire) => project.wires.find((w) => w.id === wire) ?? []);
  const standing = [...new Set(boards.flatMap((w) => [w.from.instance_id, w.to.instance_id]))].flatMap((id) => {
    const instance = project.instances.find((i) => i.id === id);
    const part = project.parts.find((p) => p.id === instance?.part_id);
    return instance && part && stands(part) ? [{ instance, part }] : [];
  });

  const used = new Set(wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]));

  // Which hole or pin each end of each wire goes into.
  const taken = new Set(placed.flatMap((p) => p.pins.map((h) => `${h.column}:${h.row}`)));
  const end = (instance: string, pin: string) => {
    const behind = standing.find((b) => b.instance.id === instance);
    if (behind) {
      const found = behind.part.pins.find((p) => p.id === pin);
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

  const label = apart
    ? "On the breadboard: take out the wires, then the parts."
    : `On the breadboard: ${said.join(". ") || "as built so far"}.`;
  // Everything the picture shows, so that it is made again only when that changes.
  const key = JSON.stringify([
    columns,
    placed.filter((p) => inPieces.has(p.instance.id)).map((p) => [p.instance.id, p.pins.map(holeName)]),
    jumpers.map((j) => [j.wire.id, j.wire.colour, j.from.name, j.to.name]),
    [...newPieces],
    [...newWires],
    standing.map((b) => b.instance.id),
    apart,
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for what is drawn.
  useEffect(() => {
    if (!canvas.current) return;
    const things = new Group();
    things.add(breadboard(columns));
    const moving: ((share: number) => void)[] = [];
    const whole = new Box3().setFromObject(things);
    const behind = standing.map((b, i) => {
      // To the left of the breadboard, side by side, as the stage is wider than it is high.
      const made = board(b.part, visible(b.instance.name), -18 - i * 31, 13);
      const room = new Box3().setFromObject(made.group);
      if (used.has(b.instance.id)) things.add(made.group);
      return { id: b.instance.id, room, ...made };
    });
    // Close on the holes in use while the breadboard is all there is, and back once a board joins it.
    const seen = behind.filter((b) => used.has(b.id));
    const far = Math.max(
      8,
      ...placed.filter((p) => inPieces.has(p.instance.id)).flatMap((p) => p.pins.map((h) => h.column)),
      ...jumpers.flatMap((j) => [j.from.hole?.column ?? 0, j.to.hole?.column ?? 0]),
    );
    const frame = seen.length
      ? seen.reduce((all, b) => all.union(b.room), whole)
      : new Box3(new Vector3(-1.6, -0.9, -1.6), new Vector3(Math.min(columns + 0.6, far + 4), 0, 6));
    // Room above, for what flies in or comes out.
    frame.max.y = apart ? 6 : 4;
    const names: Named[] = [];
    for (const p of placed) {
      if (!inPieces.has(p.instance.id)) continue;
      const made = partModel(
        p.part,
        p.pins.map((h) => ({ id: h.pin.id, at: holeAt(h) })),
      );
      things.add(made);
      // From above, into its holes.
      if (newPieces.has(p.instance.id)) moving.push((share) => made.position.setY(5 * (1 - share) ** 2));
      // Up and out, once the wires are.
      if (apart) moving.push((share) => made.position.setY(5 * Math.max(0, share * 2 - 1) ** 2));
    }
    const where = (e: (typeof jumpers)[number]["from"]): Vector3 | undefined =>
      e.hole ? holeAt(e.hole) : behind.find((b) => b.id === e.board)?.pin.get(e.pin);
    for (const { wire, from, to } of jumpers) {
      const [a, b] = [where(from), where(to)];
      if (!a || !b) continue;
      const word = wire.colour?.trim().toLowerCase() ?? "";
      const made = jumper(
        a,
        b,
        colour(word === "black" ? "wire-black" : (Object.hasOwn(KNOWN, word) && KNOWN[word]) || "blue"),
      );
      things.add(made.group);
      if (apart) moving.push((share) => made.group.position.setY(6 * Math.min(1, share * 2) ** 2));
      if (!newWires.has(wire.id)) continue;
      moving.push(made.grow);
      for (const [e, point] of [
        [from, a],
        [to, b],
      ] as const) {
        // Its name stands off the board, on the nearer side, so that it covers no part.
        const room = e.hole ? undefined : behind.find((x) => x.id === e.board)?.room;
        const [back, front] = room ? [room.min.z, room.max.z] : [-1.6, 11.6];
        names.push({ words: visible(e.name), point, z: point.z < (back + front) / 2 ? back - 2 : front + 2 });
      }
    }
    name(things, frame, names);
    try {
      shown.current = stage(
        canvas.current,
        things,
        (seconds) => {
          // Over half of each turn or so, and then held. Coming apart takes longer, as two moves.
          const share = Math.min(1, apart ? (seconds % 4) / 3 : (seconds % 2.8) / 1.5);
          for (const move of moving) move(share);
        },
        frame,
      );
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
