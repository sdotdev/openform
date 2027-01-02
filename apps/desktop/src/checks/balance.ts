// Whether the product stands, and what holds each joint against its own weight. Gravity only, at rest,
// over a few poses: the statics that CAD tools show as "centre of mass" and "joint torque".

import type { JointAt, Project, Quantity } from "@openform/contracts";
import { massOf } from "@openform/materials";
import { carriedBy, Mechanism, restsOn, SIDEWAYS, turnBy } from "@openform/twin";
import type { Mesh, Point } from "../cad/files";
import { ends } from "../cad/swing";

const G = 9.80665;
/** A print is shells and infill, not solid plastic. PLA, in kg per mm³. */
export const ESTIMATE = { fill: 0.4, density: 1.24e-6 };
/** Positions of a joint that are looked at, across its way. */
const SAMPLES = 9;

const known = (q: Quantity | undefined) => (q?.state === "known" ? q.number : undefined);
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The volume inside a closed mesh, in mm³, and its middle. */
export function solid({ positions, triangles }: Pick<Mesh, "positions" | "triangles">) {
  const at = (i: number): Point => [positions[3 * i] ?? 0, positions[3 * i + 1] ?? 0, positions[3 * i + 2] ?? 0];
  let six = 0;
  const sum: Point = [0, 0, 0];
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => at(triangles[t + n] as number)) as [Point, Point, Point];
    const v = dot(a, cross(b, c));
    six += v;
    for (const k of [0, 1, 2] as const) sum[k] += v * (a[k] + b[k] + c[k]);
  }
  if (!six) return undefined;
  return { volume: Math.abs(six / 6), middle: sum.map((s) => s / (4 * six)) as Point };
}

/** What one piece of a part weighs, and where its weight sits in it. Estimated when nobody has weighed it. */
function weightOf(project: Project, part: Project["parts"][number], mesh: Mesh) {
  const shape = solid(mesh);
  if (!shape) return undefined;
  const { mass } = part;
  // By the core's rules: a weighing of an earlier shape does not count, and the most trusted one wins.
  const found = massOf(project, part);
  const onRecord = found.state === "known" ? found.kg : undefined;
  const middle =
    mass.from === "supplied" && mass.centre_of_gravity.state === "known"
      ? (mass.centre_of_gravity.at_mm as Point)
      : shape.middle;
  return {
    kg: onRecord ?? shape.volume * ESTIMATE.density * ESTIMATE.fill,
    middle,
    estimated: onRecord === undefined,
  };
}

/** Twice the signed area of the turn a → b → c. */
const turn = (a: number[], b: number[], c: number[]) =>
  ((b[0] as number) - (a[0] as number)) * ((c[1] as number) - (a[1] as number)) -
  ((b[1] as number) - (a[1] as number)) * ((c[0] as number) - (a[0] as number));

/** The outline around points on a plane, anticlockwise. */
function hull(points: number[][]) {
  const sorted = [...points].sort((a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number));
  const half = (list: number[][]) => {
    const out: number[][] = [];
    for (const p of list) {
      while (out.length > 1 && turn(out.at(-2) as number[], out.at(-1) as number[], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Something that the product lifts or holds, on a piece by its id or name. */
export interface Carried {
  piece: string;
  grams: number;
}

/**
 * `meshes` are by part id. Pieces without a shape or a place are left out, and said in `unknown`.
 * `carries` is weight that the product takes up, put at the middle of its piece.
 */
export function balance(project: Project, meshes: Record<string, Mesh>, carries: Carried[] = []) {
  const failures: string[] = [];
  const warnings: string[] = [];
  const unknown: string[] = [];
  /** The figures, whether or not anything is wrong. */
  const loads: string[] = [];
  const up = (project.manifest.up as Point).map((v) => v / Math.hypot(...project.manifest.up)) as Point;
  const weights = new Map(
    project.parts.flatMap((part) => {
      const mesh = meshes[part.id];
      const weight = mesh && weightOf(project, part, mesh);
      return weight ? [[part.id, weight] as const] : [];
    }),
  );
  const pieces = project.instances.filter((i) => i.place.state === "known" && weights.has(i.part_id));
  const left = project.instances.filter((i) => !pieces.includes(i)).map((i) => i.name);
  if (left.length) unknown.push(`The weight of ${left.join(", ")}: it has no shape or no place.`);
  if (!pieces.length) return { failures, warnings, unknown, loads };
  const extra = new Map<string, number>();
  for (const { piece, grams } of carries) {
    const found = pieces.find((i) => i.id === piece || i.name === piece);
    if (!found) unknown.push(`The ${grams} g on ${piece}: no piece of that name has a shape and a place.`);
    else extra.set(found.id, (extra.get(found.id) ?? 0) + grams / 1000);
  }
  /** Where the corners of a piece are in a pose. */
  const cornersOf = (mechanism: Mechanism, piece: (typeof pieces)[number]) => {
    const pose = mechanism.pose(piece.id);
    const { positions } = meshes[piece.part_id] as Mesh;
    if (!pose) return [];
    return Array.from({ length: positions.length / 3 }, (_, n): Point => {
      const local: Point = [positions[3 * n] ?? 0, positions[3 * n + 1] ?? 0, positions[3 * n + 2] ?? 0];
      return turnBy(pose.turn, local).map((v, k) => v + (pose.at[k] as number)) as Point;
    });
  };

  const moving = ends(project);
  const rest = (pick: (j: (typeof moving)[number]) => number): JointAt[] =>
    moving.map((j) => ({ joint_id: j.joint.id, position: pick(j) }));
  const poses = [
    rest(() => 0),
    rest((j) => j.lowest),
    rest((j) => j.highest),
    ...moving.flatMap(({ joint, lowest, highest }) =>
      Array.from({ length: SAMPLES }, (_, n) => [
        { joint_id: joint.id, position: lowest + ((highest - lowest) * n) / (SAMPLES - 1) },
      ]),
    ),
  ];

  // Two directions along the ground.
  const side = cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  const flat = [side, cross(up, side)] as const;
  const onGround = (p: Point) => [dot(p, flat[0]), dot(p, flat[1])];
  const drawn = new Mechanism(project, [], new Set());
  // What is fixed to a held piece stands with it, such as feet on a chassis.
  const still = new Set(project.instances.filter((i) => i.held).map((i) => i.id));
  for (let size = -1; size < still.size; ) {
    size = still.size;
    for (const { parent, child, moves } of project.joints) {
      if (moves.motion !== "fixed") continue;
      if (still.has(parent)) still.add(child);
      if (still.has(child)) still.add(parent);
    }
  }
  const corners = pieces.filter((i) => still.has(i.id)).flatMap((piece) => cornersOf(drawn, piece));
  const floor = corners.reduce((low, p) => Math.min(low, dot(p, up)), Infinity);
  const foot = hull(corners.filter((p) => dot(p, up) < floor + 1).map(onGround));
  if (foot.length < 3) unknown.push("Whether it tips over: no piece that is held still has a flat foot.");

  /** The turning strength of the motor that drives a joint, or 0 when it is not known. */
  const stallOf = (joint: Project["joints"][number]) => {
    const motor = project.instances.find((i) => i.id === joint.driven_by?.motor);
    const ratings = project.parts.find((p) => p.id === motor?.part_id)?.actuator?.ratings ?? [];
    return Math.max(0, ...ratings.map((r) => known(r.stall_strength) ?? 0));
  };

  /** The worst load of each joint over the poses: N·mm when it turns, N when it slides. */
  const worst = new Map<string, number>();
  let tips: number | undefined;
  let heaviest = 0;
  /** What tips each motor's shaft over: the worst, and the worst where nothing else holds the far end. */
  const tipping = new Map<string, { worst: number; alone: number }>();
  for (const pose of poses) {
    const mechanism = new Mechanism(project, pose, new Set());
    const at = new Map(
      pieces.flatMap((piece) => {
        const placed = mechanism.pose(piece.id);
        const weight = weights.get(piece.part_id);
        if (!placed || !weight) return [];
        const middle = turnBy(placed.turn, weight.middle).map((v, k) => v + (placed.at[k] as number)) as Point;
        return [[piece.id, { middle, kg: weight.kg + (extra.get(piece.id) ?? 0) }] as const];
      }),
    );
    const all = [...at.values()];
    const kg = all.reduce((sum, p) => sum + p.kg, 0);
    heaviest = Math.max(heaviest, kg);
    if (foot.length >= 3 && kg > 0) {
      const centre = [0, 1, 2].map((k) => all.reduce((s, p) => s + p.kg * (p.middle[k] as number), 0) / kg) as Point;
      const point = onGround(centre);
      // How far outside the outline, in mm.
      const out = Math.max(
        ...foot.map((a, n) => {
          const b = foot[(n + 1) % foot.length] as number[];
          const length = Math.hypot((b[0] as number) - (a[0] as number), (b[1] as number) - (a[1] as number));
          return length ? -turn(a, b, point) / length : 0;
        }),
      );
      if (out > 0) tips = Math.max(tips ?? 0, out);
    }
    for (const { joint, turns } of moving) {
      const line = mechanism.line(joint.id);
      if (!line) continue;
      let load = 0;
      for (const id of carriedBy(project, joint.child)) {
        const piece = at.get(id);
        if (!piece) continue;
        const weight = up.map((v) => -v * piece.kg * G) as Point;
        load += dot(line.axis, turns ? cross(sub(piece.middle, line.point), weight) : weight);
      }
      worst.set(joint.id, Math.max(worst.get(joint.id) ?? 0, Math.abs(load)));

      // A joint on its motor itself is carried by that shaft. Joined to anything else it has a pivot.
      if (!turns || joint.parent !== joint.driven_by?.motor) continue;
      const below = carriedBy(project, joint.child);
      let moment: Point = [0, 0, 0];
      let [mass, x, y] = [0, 0, 0];
      for (const id of below) {
        const piece = at.get(id);
        if (!piece) continue;
        const arm = sub(piece.middle, line.point);
        const turning = cross(arm, up.map((v) => -v * piece.kg * G) as Point);
        moment = moment.map((v, k) => v + (turning[k] as number)) as Point;
        const [ax, ay] = onGround(arm) as [number, number];
        [mass, x, y] = [mass + piece.kg, x + piece.kg * ax, y + piece.kg * ay];
      }
      // What is about the joint's own axis is the motor's work; the rest tips the shaft in its bearing.
      const along = dot(moment, line.axis) / dot(line.axis, line.axis);
      const across = Math.hypot(...moment.map((v, k) => v - along * (line.axis[k] as number)));
      const stall = stallOf(joint);
      const found = tipping.get(joint.id) ?? { worst: 0, alone: 0 };
      found.worst = Math.max(found.worst, across);
      if (stall && across > stall * SIDEWAYS && across > found.alone) {
        const carried = pieces.filter((i) => below.has(i.id)).flatMap((i) => cornersOf(mechanism, i));
        const others = pieces.filter((i) => !below.has(i.id)).map((i) => cornersOf(mechanism, i));
        const out = Math.hypot(x, y) / mass / 2;
        if (!restsOn(up, floor, carried, others, line.point, out)) found.alone = across;
      }
      tipping.set(joint.id, found);
    }
  }

  const added = [...extra.values()].reduce((sum, kg) => sum + kg, 0);
  loads.push(
    `It weighs ${Math.round((heaviest - added) * 1000)} g${added ? `, and carries ${Math.round(added * 1000)} g more` : ""}.`,
  );
  const guessed = [...weights.values()].some((w) => w.estimated)
    ? `, with prints estimated at ${ESTIMATE.fill * 100}% of solid PLA`
    : "";
  if (tips !== undefined)
    warnings.push(
      `It tips over unless it is fixed down: its centre of mass goes ${Math.round(tips)} mm past its foot${guessed}.`,
    );
  for (const { joint, turns } of moving) {
    const need = worst.get(joint.id) ?? 0;
    const unit = turns ? "N·mm" : "N";
    const figure = `${joint.name} takes ${Math.round(need * 10) / 10} ${unit} to hold its own weight${guessed}`;
    const drive = joint.driven_by;
    if (drive) {
      const stall = stallOf(joint);
      // What arrives at the joint. An unknown efficiency is taken as none lost, which is said by the run.
      const gives = drive.ratio ? (stall * (known(drive.efficiency) ?? 1)) / Math.abs(drive.ratio) : 0;
      const side = tipping.get(joint.id);
      const takes = stall * SIDEWAYS;
      if (gives && turns)
        loads.push(
          `${joint.name}: ${Math.round(need * 10) / 10} of the ${Math.round(gives)} N·mm that turns it${side ? `, and ${Math.round(side.worst)} N·mm sideways on the shaft, which openform trusts with ${Math.round(takes)}` : ""}.`,
        );
      if (side?.alone)
        failures.push(
          `${joint.name} hangs on its motor's shaft alone and tips it with ${Math.round(side.alone)} N·mm${guessed}; openform trusts such a bearing with about ${Math.round(takes)}. Rest the far end on a foot or wheel, carry it on a pivot or bearing (make that the joint's parent), or move the weight closer in.`,
        );
      if (!gives || !turns) unknown.push(`Whether its motor holds ${joint.name}: ${figure}.`);
      else if (need > gives) failures.push(`${figure}, and its motor stalls at ${Math.round(gives)} N·mm.`);
      else if (need > gives / 2)
        warnings.push(`${figure}, more than half of the ${Math.round(gives)} N·mm at which its motor stalls.`);
    } else if (need > 0.5 && joint.moves.motion !== "fixed") {
      const friction = known(joint.moves.friction);
      if (friction === undefined) unknown.push(`Whether ${joint.name} stays where it is put: ${figure}.`);
      else if (need > friction) failures.push(`${figure}, more than its friction of ${friction} ${unit}, so it falls.`);
    }
  }
  return { failures, warnings, unknown, loads };
}
