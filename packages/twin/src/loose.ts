// What is not held by anything: loose pieces and a band that has been let go. Rapier's rigid bodies move
// them under gravity, over a flat floor under the product, and against every other piece, which pushes
// them and is never pushed back. Lengths are mm, masses kg and times seconds, so forces are in mN.
import RAPIER from "@dimforge/rapier3d-compat";
import type { InstanceId, Project } from "@openform/contracts";
import { body, type Shapes } from "./contact.ts";
import type { Weights } from "./load.ts";
import type { Mechanism } from "./motion.ts";
import { add, dot, length, minus, type Pose, scale, type Turn, turnBy, type Vector } from "./space.ts";
import { known } from "./values.ts";

const GRAVITY_MM = 9806.65;
/** About a plastic part, in kg for each mm³, for a piece whose mass nobody knows. */
const DENSITY = 1e-6;
/** Air on a flying band: half of 1.2 kg/m³, times 1 for its shape, times 200 mm². In kg for each mm. */
const AIR = 1.2e-7;
/** How large a flying band is taken to be, in mm. */
const BAND = 5;
const THICK = 100;
const WIDE = 5000;

export interface Flying {
  body: RAPIER.RigidBody;
  from: Vector;
}

const xyz = ([x, y, z]: Vector) => ({ x, y, z });
const xyzw = ([x, y, z, w]: Turn) => ({ x, y, z, w });
const vector = ({ x, y, z }: { x: number; y: number; z: number }): Vector => [x, y, z];

/** The pieces that fall: nothing holds them, and no joint, wire or line does. */
export function loosePieces(project: Project, shapes: Shapes): InstanceId[] {
  // Without a held piece nothing says what the product stands on, so nothing is taken to be loose.
  if (!project.instances.some((i) => i.held)) return [];
  const tied = new Set<string>([
    ...project.joints.flatMap((j) => [j.parent, j.child]),
    ...project.wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]),
  ]);
  return project.instances
    .filter((i) => !i.held && !i.strung && !tied.has(i.id) && i.place.state === "known" && shapes[i.part_id]?.length)
    .map((i) => i.id);
}

/** Pieces joined or wired to each other but to nothing that is held. In reality they would fall together. */
export function adrift(project: Project): InstanceId[] {
  if (!project.instances.some((i) => i.held)) return [];
  const links = [
    ...project.joints.map((j) => [j.parent, j.child] as const),
    ...project.wires.map((w) => [w.from.instance_id, w.to.instance_id] as const),
  ];
  const holds = new Set<string>(project.instances.filter((i) => i.held).map((i) => i.id));
  for (let size = -1; size < holds.size; ) {
    size = holds.size;
    for (const [a, b] of links) {
      if (holds.has(a)) holds.add(b);
      if (holds.has(b)) holds.add(a);
    }
  }
  const tied = new Set<string>(links.flat());
  return project.instances.filter((i) => tied.has(i.id) && !holds.has(i.id)).map((i) => i.id);
}

export class Loose {
  readonly #world: RAPIER.World;
  readonly #mechanism: Mechanism;
  readonly #up: Vector;
  readonly #loose = new Map<InstanceId, { body: RAPIER.RigidBody; from: Vector }>();
  /** The other pieces, which move only as the product moves them. */
  readonly #solid: { id: InstanceId; body: RAPIER.RigidBody }[] = [];
  readonly #flying: Flying[] = [];

  constructor(
    project: Project,
    mechanism: Mechanism,
    shapes: Shapes,
    weights: Weights,
    loose: InstanceId[],
    up: Vector,
    limits: Set<string>,
  ) {
    this.#mechanism = mechanism;
    this.#up = scale(up, 1 / length(up));
    this.#world = new RAPIER.World(xyz(scale(this.#up, -GRAVITY_MM)));
    // How deep Rapier lets things sink into each other grows with this. At 100 it is 0.1 mm.
    this.#world.integrationParameters.lengthUnit = 100;
    // Stiffer than its 30 Hz, or a stack of parts sags by millimetres.
    this.#world.integrationParameters.contact_natural_frequency = 120;
    this.#world.integrationParameters.numSolverIterations = 8;
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const falls = new Set(loose);
    let lowest = Number.POSITIVE_INFINITY;
    for (const piece of project.instances) {
      const part = parts.get(piece.part_id);
      const pose = mechanism.pose(piece.id);
      if (!part || !pose || piece.strung) continue;
      const solids = (shapes[piece.part_id] ?? []).map((s) => body(s, part.name));
      if (!solids.length) continue;
      for (const { corners } of solids) {
        for (const corner of corners) lowest = Math.min(lowest, dot(add(pose.at, turnBy(pose.turn, corner)), this.#up));
      }
      const moves = falls.has(piece.id);
      const made = this.#world.createRigidBody(
        (moves ? RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true) : RAPIER.RigidBodyDesc.kinematicPositionBased())
          .setTranslation(...pose.at)
          .setRotation(xyzw(pose.turn)),
      );
      const mass = known(weights[piece.part_id]?.mass ?? (part.mass.from === "supplied" ? part.mass.mass : undefined));
      if (moves && mass === undefined) {
        limits.add(`The mass of ${piece.name} is not known, so it is taken to be as heavy as solid plastic.`);
      }
      for (const { shape, local } of solids) {
        const desc = new RAPIER.ColliderDesc(shape)
          .setTranslation(...local.at)
          .setRotation(xyzw(local.turn))
          .setFriction(0.5)
          .setRestitution(0.2);
        if (mass !== undefined && mass > 0) desc.setMass(mass / solids.length);
        else desc.setDensity(DENSITY);
        this.#world.createCollider(desc, made);
      }
      if (moves) this.#loose.set(piece.id, { body: made, from: pose.at });
      else this.#solid.push({ id: piece.id, body: made });
    }
    if (!Number.isFinite(lowest)) lowest = 0;
    // The floor: a wide slab whose top is at the lowest point of the product, its y axis turned to up.
    const [x, y, z] = this.#up;
    const w = 1 + y;
    const size = Math.hypot(z, 0, -x, w);
    const turn: Turn = size > 1e-6 ? [z / size, 0, -x / size, w / size] : [1, 0, 0, 0];
    this.#world.createCollider(
      RAPIER.ColliderDesc.cuboid(WIDE, THICK, WIDE)
        .setTranslation(...scale(this.#up, lowest - THICK))
        .setRotation(xyzw(turn))
        .setFriction(0.6)
        .setRestitution(0.2),
    );
  }

  free() {
    this.#world.free();
  }

  has(id: InstanceId): boolean {
    return this.#loose.has(id);
  }

  pose(id: InstanceId): Pose | undefined {
    const made = this.#loose.get(id)?.body;
    if (!made) return undefined;
    const t = made.translation();
    const r = made.rotation();
    return { at: [t.x, t.y, t.z], turn: [r.x, r.y, r.z, r.w] };
  }

  /** How far a loose piece has gone from where it began, and how high it is above there. */
  travelled(id: InstanceId): { moved_mm: number; rose_mm: number } | undefined {
    const one = this.#loose.get(id);
    if (!one) return undefined;
    const gone = minus(vector(one.body.translation()), one.from);
    return { moved_mm: length(gone), rose_mm: dot(gone, this.#up) };
  }

  mass(id: InstanceId): number {
    return this.#loose.get(id)?.body.mass() ?? 0;
  }

  /** A test weight that is put on a loose piece. */
  weigh(id: InstanceId, kg: number) {
    this.#loose.get(id)?.body.setAdditionalMass(kg, true);
  }

  /** A pull on a loose piece, in N, at a spot in the product's space, for one step. */
  pull(id: InstanceId, newtons: Vector, at: Vector, seconds: number) {
    this.#loose.get(id)?.body.applyImpulseAtPoint(xyz(scale(newtons, 1000 * seconds)), xyz(at), true);
  }

  /** Something small that is thrown, at a speed in mm for each second. */
  throw(at: Vector, velocity: Vector, kg: number): Flying {
    const made = this.#world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(...at)
        .setLinvel(...velocity)
        .setCcdEnabled(true),
    );
    this.#world.createCollider(RAPIER.ColliderDesc.ball(BAND).setMass(kg).setFriction(0.8), made);
    const flying = { body: made, from: at };
    this.#flying.push(flying);
    return flying;
  }

  /** One step. `moved` is how the whole product has driven from where it began. True while anything moves. */
  step(seconds: number, moved: ((pose: Pose) => Pose) | undefined): boolean {
    for (const { id, body: made } of this.#solid) {
      const pose = this.#mechanism.pose(id) as Pose;
      const now = moved ? moved(pose) : pose;
      made.setNextKinematicTranslation(xyz(now.at));
      made.setNextKinematicRotation(xyzw(now.turn));
    }
    for (const { body: made } of this.#flying) {
      const v = vector(made.linvel());
      const speed = length(v);
      if (speed > 1 && !made.isSleeping()) {
        const slow = Math.min(0.5, (AIR * speed * seconds) / made.mass());
        made.setLinvel(xyz(scale(v, 1 - slow)), true);
      }
    }
    this.#world.timestep = seconds;
    this.#world.step();
    return [...this.#loose.values(), ...this.#flying].some(
      ({ body: made }) => !made.isSleeping() && length(vector(made.linvel())) > 5,
    );
  }
}
