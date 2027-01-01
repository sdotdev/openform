import { expect, test } from "vitest";
import { jumperCm, loadContact, wireWay } from "../src/index.ts";
import type { Mechanism } from "../src/motion.ts";
import { Problems } from "../src/problems.ts";
import { Snags } from "../src/snag.ts";

// An arm on a turning joint, with a light on its end that is wired to a board on the desk.
test("a wire to a turning arm is pulled, winds up, and is caught by what sweeps through it", async () => {
  await loadContact();
  const known = (at_mm: number[]) => ({ state: "known", at_mm, turn: [0, 0, 0, 1] });
  const piece = (id: string, at: number[]) => ({ id, part_id: id, name: id, place: known(at), held: false });
  const wire = (to: string, via?: number[][]) => ({
    id: to,
    from: { instance_id: "board", pin_id: "a" },
    to: { instance_id: to, pin_id: "a" },
    ...(via && { via }),
  });
  const turns = (id: string, child: string) => ({
    id,
    name: id,
    parent: "board",
    child,
    moves: { motion: "turns", about_mm: [0, 0, 0], axis: [0, 1, 0] },
  });
  const project = {
    parts: ["board", "light", "bar", "lamp"].map((id) => ({ id, name: id, pins: [] })),
    instances: [
      piece("board", [-40, 0, 0]),
      piece("light", [-20, 0, 0]),
      piece("bar", [0, 0, 0]),
      piece("lamp", [-40, 0, -60]),
    ],
    joints: [turns("shoulder", "light"), turns("sweep", "bar")],
    wires: [wire("light"), wire("lamp")],
  };
  const at: Record<string, number> = { shoulder: 0, sweep: 0 };
  const turned = (angle: number, p: number[]) => {
    const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const [x = 0, y = 0, z = 0] = p;
    return [c * x + s * z, y, c * z - s * x];
  };
  const mechanism = {
    position: (id: string) => at[id],
    pose: (id: string) => {
      const place = project.instances.find((i) => i.id === id)?.place.at_mm as number[];
      const angle = id === "light" ? (at.shoulder ?? 0) : id === "bar" ? (at.sweep ?? 0) : 0;
      return { at: turned(angle, place), turn: [0, 0, 0, 1] };
    },
  } as unknown as Mechanism;
  const shapes = {
    bar: [
      {
        solid: "box" as const,
        half_mm: [8, 30, 8] as [number, number, number],
        at_mm: [0, 0, 0] as [number, number, number],
      },
    ],
  };
  const problems = new Problems();
  const snags = new Snags(project as never, mechanism, shapes, problems, [0, 1, 0]);
  const kinds = () =>
    problems
      .list()
      .map((p) => p.kind)
      .sort();

  snags.check(0);
  expect(kinds()).toEqual([]);
  // The light goes half way round: the wire to it now runs through the bar, and is too short.
  at.shoulder = 180;
  snags.check(1);
  at.shoulder = 400;
  snags.check(2);
  expect(kinds()).toContain("wire_twisted");
  expect(kinds()).toContain("wire_pulled");
  expect(kinds()).toContain("wire_caught");
  // Back where it started, nothing is happening any more.
  at.shoulder = 0;
  snags.check(3);
  expect(problems.list().filter((p) => p.now)).toEqual([]);
});

test("a way point tied to a piece is said in that piece's own space", () => {
  const half = Math.SQRT1_2;
  const instances = [{ id: "neck", place: { state: "known", at_mm: [10, 0, 0], turn: [0, 0, half, half] } }];
  const way = wireWay(
    { instances } as never,
    {
      via: [
        [10, 5, 0],
        [1, 2, 3],
      ],
      via_on: ["neck", null],
    } as never,
  );
  expect(way[0]!.on).toBe("neck");
  expect(way[0]!.at.map((n) => Math.round(n) + 0)).toEqual([5, 0, 0]);
  expect(way[1]).toEqual({ at: [1, 2, 3] });
});

test("a wire's jumper is the next length sold above its way with some to spare", () => {
  const piece = (id: string, x: number) => ({
    id,
    part_id: id,
    place: { state: "known", at_mm: [x, 0, 0], turn: [0, 0, 0, 1] },
  });
  const wire = {
    id: "w",
    from: { instance_id: "a", pin_id: "p" },
    to: { instance_id: "b", pin_id: "p" },
    via: [[0, -5, 0]],
  };
  const cm = (x: number) => jumperCm({ parts: [], instances: [piece("a", 0), piece("b", x)] } as never, wire as never);
  expect([cm(50), cm(150), cm(400)]).toEqual([10, 20, 50]);
});
