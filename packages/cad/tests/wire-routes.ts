// Takes the wires of an example round the parts: where a stretch of a wire would go through one, it is
// led round it. Worked on the example's written files, at rest, with each piece's contact hulls.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Box3, CubicBezierCurve3, Quaternion, Vector3 } from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";

/** Between the points that are tried, in mm. */
const CELL = 2.5;
/** What a wire keeps off a part: half its own thickness, and a little more. */
const CLEAR = 1;
/** A wire ends in its pin, so this near its ends it may be inside what holds the pin. */
const AT_PIN = 6;
/** How far from its pin a wire may still be inside the part that the pin is on. */
const OWN = 10;
/** Solids further apart than this do not hold each other. */
const APART = 1;

type Triple = [number, number, number];
interface Wire {
  from: { instance_id: string; pin_id: string };
  to: { instance_id: string; pin_id: string };
  via?: Triple[];
  via_on?: (string | null)[];
}

interface Joint {
  child: string;
  moves: {
    motion: string;
    about_mm?: Triple;
    axis?: Triple;
    lowest?: { number?: number };
    highest?: { number?: number };
  };
}

function read(folder: string) {
  const json = (path: string) => JSON.parse(readFileSync(join(folder, path), "utf8"));
  const joints = (existsSync(join(folder, "joints")) ? readdirSync(join(folder, "joints")) : []).map(
    (file) => json(`joints/${file}`) as Joint,
  );
  const pieces = new Map(
    readdirSync(join(folder, "instances")).map((file) => {
      const i = json(`instances/${file}`);
      const files: { path: string; sha256: string }[] = json(`artifacts/${i.part_id}-shape.json`).latest.files;
      const contact = files.find((f) => f.path.endsWith("part.solids.json")) as { sha256: string };
      const turn = new Quaternion(...(i.place.turn as [number, number, number, number]));
      const at = new Vector3(...(i.place.at_mm as Triple));
      const world = (p: number[]) => new Vector3(...(p as Triple)).applyQuaternion(turn).add(at);
      const local = (p: Vector3) => p.clone().sub(at).applyQuaternion(turn.clone().invert());
      const solids = json(`artifacts/files/${contact.sha256}`).solids as { points_mm: number[][] }[];
      const hull = (points: Vector3[]) => ({
        hull: new ConvexHull().setFromPoints(points),
        box: new Box3().setFromPoints(points),
      });
      const hulls = solids.map((s) => hull(s.points_mm.map(world)));
      // Where it goes as its joint turns or slides through its range, which a wire is to stay out of.
      const swept = joints
        .filter((joint) => joint.child === i.id)
        .flatMap(({ moves: { motion, about_mm, axis, lowest, highest } }) => {
          const [low, high] = [lowest?.number, highest?.number];
          if (!axis || low === undefined || high === undefined) return [];
          const way = new Vector3(...axis).normalize();
          const about = new Vector3(...(about_mm ?? [0, 0, 0]));
          return [0.25, 0.5, 0.75, 1].flatMap((share) => {
            const by = low + (high - low) * share;
            const move = (p: Vector3) =>
              motion === "slides"
                ? p.addScaledVector(way, by)
                : p
                    .sub(about)
                    .applyAxisAngle(way, (by * Math.PI) / 180)
                    .add(about);
            return solids.map((s) => hull(s.points_mm.map((q) => move(world(q)))));
          });
        });
      const middle = () => hulls.reduce((all, h) => all.union(h.box), new Box3()).getCenter(new Vector3());
      return [
        i.id as string,
        {
          name: i.name as string,
          world,
          local,
          middle,
          hulls,
          swept: [...hulls, ...swept],
          part: json(`parts/${i.part_id}.json`),
        },
      ];
    }),
  );
  const wires = readdirSync(join(folder, "wires")).map((file) => ({ file, wire: json(`wires/${file}`) as Wire }));
  return { pieces, wires };
}

type Pieces = ReturnType<typeof read>["pieces"];

/** The names of the pieces within `clear` of a point. */
function inside(pieces: Pieces, p: Vector3, clear: number, where: "hulls" | "swept" = "hulls") {
  return [...pieces.values()]
    .filter((piece) =>
      piece[where].some(
        (h) =>
          h.box.distanceToPoint(p) <= clear &&
          (h.hull.faces as unknown as { distanceToPoint(p: Vector3): number }[]).every(
            (face) => face.distanceToPoint(p) <= clear,
          ),
      ),
    )
    .map((piece) => piece.name);
}

/** A wire's ends, and its way as it is drawn: straight through its points, or else one arc. */
function drawn(pieces: Pieces, wire: Wire) {
  const [a, b] = [wire.from, wire.to].map((end) => {
    const piece = pieces.get(end.instance_id)!;
    const pin = piece.part.pins.find((p: { id: string }) => p.id === end.pin_id);
    // A pin with no place is drawn from the middle of its piece.
    return pin.place.state === "known" ? piece.world(pin.place.at_mm) : piece.middle();
  }) as [Vector3, Vector3];
  const via = (wire.via ?? []).map((p, n) => {
    const on = wire.via_on?.[n];
    return on ? pieces.get(on)!.world(p) : new Vector3(...p);
  });
  const lift = new Vector3(0, 0, 4 + a.distanceTo(b) * 0.15);
  const points = via.length
    ? [a, ...via, b]
    : new CubicBezierCurve3(a, a.clone().add(lift), b.clone().add(lift), b).getPoints(24);
  return { a, b, points };
}

/** The points of a straight stretch, half a millimetre apart, that are clear of the wire's own pins. */
function along(from: Vector3, to: Vector3, ends: Vector3[]) {
  const count = Math.ceil(from.distanceTo(to) / 0.5) || 1;
  return Array.from({ length: count + 1 }, (_, n) => from.clone().lerp(to, n / count)).filter((p) =>
    ends.every((end) => p.distanceTo(end) >= AT_PIN),
  );
}

/** Each wire and part it goes through, in words. None is what is wanted. */
export function through(folder: string): string[] {
  const { pieces, wires } = read(folder);
  return wires.flatMap(({ file, wire }) => {
    const { a, b, points } = drawn(pieces, wire);
    const hit = new Set<string>();
    for (let n = 1; n < points.length; n++)
      for (const p of along(points[n - 1]!, points[n]!, [a, b])) {
        // Close to its pin a wire is still on the lead of the part that has it.
        const own = [a, b].flatMap((pin, at) =>
          p.distanceTo(pin) < OWN ? [pieces.get([wire.from, wire.to][at]!.instance_id)!.name] : [],
        );
        for (const name of inside(pieces, p, 0)) if (!own.includes(name)) hit.add(name);
      }
    return [...hit].map((name) => `${file} through ${name}`);
  });
}

/** Each solid that no chain of touching solids ties to the rest, by the boxes round them, in words. */
export function adrift(folder: string): string[] {
  const all = [...read(folder).pieces.values()].flatMap((piece) =>
    piece.hulls.map((h) => ({ name: piece.name, box: h.box.clone().expandByScalar(APART / 2) })),
  );
  const groups: (typeof all)[] = [];
  for (const one of all) {
    const near = groups.filter((group) => group.some((other) => other.box.intersectsBox(one.box)));
    const joined = [one, ...near.flat()];
    groups.splice(0, groups.length, ...groups.filter((group) => !near.includes(group)), joined);
  }
  const [, ...others] = groups.sort((a, b) => b.length - a.length);
  return others.map((group) => [...new Set(group.map((s) => s.name))].join(" and "));
}

/** The shortest way from one point to another that keeps out of the parts, where there is one. */
function way(pieces: Pieces, from: Vector3, to: Vector3, ends: Vector3[]): Vector3[] {
  const blocked = new Map<string, boolean>();
  const isBlocked = (p: Vector3) => {
    const key = p.toArray().join();
    let known = blocked.get(key);
    if (known === undefined) {
      known = p.z < CLEAR || inside(pieces, p, CLEAR, "swept").length > 0;
      blocked.set(key, known);
    }
    return known;
  };
  const at = ([i, j, k]: Triple) => new Vector3(i, j, k).multiplyScalar(CELL).add(from);
  const goal = to.clone().sub(from).divideScalar(CELL).round().toArray() as Triple;
  const steps = [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((k): Triple => [i, j, k])));
  type Node = { cell: Triple; cost: number; total: number; back?: Node };
  const open: Node[] = [{ cell: [0, 0, 0], cost: 0, total: 0 }];
  const best = new Map<string, number>([["0,0,0", 0]]);
  // A heap, least total first.
  const pop = () => {
    const first = open[0]!;
    const last = open.pop()!;
    if (open.length) {
      let n = 0;
      for (;;) {
        let c = 2 * n + 1;
        if (c >= open.length) break;
        if (c + 1 < open.length && open[c + 1]!.total < open[c]!.total) c++;
        if (open[c]!.total >= last.total) break;
        open[n] = open[c]!;
        n = c;
      }
      open[n] = last;
    }
    return first;
  };
  const push = (node: Node) => {
    let n = open.length;
    while (n > 0 && open[(n - 1) >> 1]!.total > node.total) {
      open[n] = open[(n - 1) >> 1]!;
      n = (n - 1) >> 1;
    }
    open[n] = node;
  };
  for (let tries = 0; open.length && tries < 1_000_000; tries++) {
    const node = pop();
    if (node.cell.every((v, n) => v === goal[n])) {
      const path: Vector3[] = [];
      for (let n: Node | undefined = node; n; n = n.back) path.unshift(at(n.cell));
      path[0] = from;
      path[path.length - 1] = to;
      // Straight stretches wherever they are as clear, so that the wire has few bends.
      const clear = (p: Vector3, q: Vector3) =>
        along(p, q, ends).every((r) => r.z >= 0.5 && inside(pieces, r, CLEAR * 0.8, "swept").length === 0);
      const short = [from];
      for (let n = 0; n < path.length - 1; ) {
        let next = path.length - 1;
        while (next > n + 1 && !clear(path[n]!, path[next]!)) next--;
        short.push(path[next]!);
        n = next;
      }
      return short;
    }
    for (const step of steps) {
      if (step.every((v) => v === 0)) continue;
      const cell = node.cell.map((v, n) => v + step[n]!) as Triple;
      const point = at(cell);
      // Through a part only where there is no other way, which is next to a pin.
      const near = ends.some((end) => point.distanceTo(end) < AT_PIN + 2);
      const cost = node.cost + Math.hypot(...step) * (isBlocked(point) ? (near ? 40 : 400) : 1);
      const key = cell.join();
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost);
      push({ cell, cost, total: cost + 1.5 * Math.hypot(...cell.map((v, n) => v - goal[n]!)), back: node });
    }
  }
  return [from, to];
}

/** With `byHand`, a wire tied by hand is led round parts only between its pins and its first and last ties. */
export function routeWires(folder: string, byHand = false) {
  const { pieces, wires } = read(folder);
  const round = (p: Vector3) => p.toArray().map((v) => Math.round(v * 10) / 10) as Triple;
  for (const { file, wire } of wires) {
    const { a, b, points } = drawn(pieces, wire);
    const ends = [a, b];
    const free = (from: Vector3, to: Vector3) =>
      along(from, to, ends).every((p) => inside(pieces, p, 0, "swept").length === 0);
    if (points.every((p, n) => n === 0 || free(points[n - 1]!, p))) continue;
    // Stretch by stretch between the points that it is tied to, which stay.
    const tied = wire.via?.length ? points : [a, b];
    const via: Triple[] = [];
    const via_on: (string | null)[] = [];
    const add = (p: Vector3, on: string | null) => {
      via.push(round(on ? pieces.get(on)!.local(p) : p));
      via_on.push(on);
    };
    for (let n = 1; n < tied.length; n++) {
      const [from, to] = [tied[n - 1]!, tied[n]!];
      // The stretches between ties by hand cross joints close to their axes, and stay as they are.
      if (!free(from, to) && !(byHand && n > 1 && n < tied.length - 1)) {
        // A new point is tied as the end of its stretch is, so that it moves with it.
        const on = wire.via_on?.[Math.min(n - 1, (wire.via?.length ?? 0) - 1)] ?? null;
        for (const p of way(pieces, from, to, ends).slice(1, -1)) add(p, on);
      }
      if (n < tied.length - 1) add(to, wire.via_on?.[n - 1] ?? null);
    }
    // The arc can go through a part where the straight line does not. A point in the middle draws it straight.
    if (!via.length) add(a.clone().lerp(b, 0.5), null);
    const { via: _, via_on: __, ...rest } = wire;
    const next = { ...rest, ...(via.length && { via }), ...(via_on.some(Boolean) && { via_on }) };
    writeFileSync(join(folder, "wires", file), `${JSON.stringify(next, null, 2)}\n`);
  }
}
