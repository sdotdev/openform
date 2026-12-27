// The 3D view: the solids of each part, at the places it is given. It draws only
// when something changed, from one loop.
import { Awake, type Frame, type Solid } from "@openform/twin";
import {
  AmbientLight,
  Box3,
  BoxGeometry,
  type BufferGeometry,
  DirectionalLight,
  EdgesGeometry,
  GridHelper,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";

export interface Piece {
  id: string;
  solids: Solid[];
  /** By what it is made of. Bought parts, and parts of nothing known, are grey. */
  colour?: number | undefined;
}

export type Places = Frame["places"];

function geometry(solid: Solid): BufferGeometry {
  if (solid.solid === "hull") return new ConvexGeometry(solid.points_mm.map((p) => new Vector3(...p)));
  const [x, y, z] = solid.half_mm;
  const box = new BoxGeometry(2 * x, 2 * y, 2 * z);
  if (solid.turn) box.applyQuaternion(new Quaternion(...solid.turn));
  return box.translate(...solid.at_mm);
}

export class View {
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(40, 1, 1, 100_000);
  readonly #pieces = new Map<string, Group>();
  readonly #solid = new MeshLambertMaterial({ color: 0x9aa3ad });
  readonly #edge = new LineBasicMaterial({ color: 0x3a4048 });
  /** For the two pieces of a clash. */
  readonly #clash = new MeshLambertMaterial({ color: 0xe5484d, emissive: 0x4a0d10 });
  /** One for each colour of material. */
  readonly #colours = new Map<number, MeshLambertMaterial>();
  #floor: GridHelper | undefined;
  readonly #awake: Awake;
  /** Turns the y axis, which the camera circles, onto the product's up. */
  readonly #upright: Quaternion;
  readonly #centre = new Vector3();
  #angle = 0.7;
  #height = 0.5;
  #far = 300;
  #fitted = false;
  #moving = false;
  #waiting = 0;
  readonly #unlisten: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    pixel: HTMLElement,
    up: readonly [number, number, number],
    lost: (lost: boolean) => void,
  ) {
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    this.#renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    // The graphics can be taken away and given back, after a driver restart or
    // sleep. Three rebuilds what it holds, and nothing else would draw again.
    const gone = () => lost(true);
    const back = () => {
      lost(false);
      this.draw();
    };
    canvas.addEventListener("webglcontextlost", gone);
    canvas.addEventListener("webglcontextrestored", back);
    this.#unlisten = () => {
      canvas.removeEventListener("webglcontextlost", gone);
      canvas.removeEventListener("webglcontextrestored", back);
    };
    this.#awake = new Awake(pixel);
    const axis = new Vector3(...up).normalize();
    this.#upright = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis);
    this.#camera.up.copy(axis);
    const sun = new DirectionalLight(0xffffff, 2);
    sun.position.set(1, 2, 1.5).applyQuaternion(this.#upright);
    this.#scene.add(new AmbientLight(0xffffff, 1.2), sun);
  }

  show(pieces: readonly Piece[]) {
    this.#clear();
    for (const { id, solids, colour } of pieces) {
      const group = new Group();
      const material = colour === undefined ? this.#solid : this.#colour(colour);
      group.userData.material = material;
      for (const solid of solids) {
        const shape = geometry(solid);
        group.add(new Mesh(shape, material), new LineSegments(new EdgesGeometry(shape, 20), this.#edge));
      }
      group.visible = false;
      this.#pieces.set(id, group);
      this.#scene.add(group);
    }
    this.#fitted = false;
    this.draw();
  }

  #colour(colour: number) {
    const made = this.#colours.get(colour) ?? new MeshLambertMaterial({ color: colour });
    this.#colours.set(colour, made);
    return made;
  }

  /** Tints the pieces that touch another, and gives the rest their own colour. */
  touching(ids: ReadonlySet<string>) {
    for (const [id, group] of this.#pieces) {
      for (const child of group.children) {
        if (child instanceof Mesh) child.material = ids.has(id) ? this.#clash : group.userData.material;
      }
    }
    // For tests: which pieces are tinted.
    this.#renderer.domElement.dataset.tinted = [...ids].filter((id) => this.#pieces.has(id)).join(" ");
    this.draw();
  }

  /** A faint grid under everything, so that the product stands on something. */
  #lay(box: Box3) {
    this.#removeFloor();
    const size = box.getSize(new Vector3()).length();
    const floor = new GridHelper(Math.ceil(size / 50) * 100, Math.ceil(size / 50) * 10, 0x6b737d, 0x6b737d);
    floor.material.transparent = true;
    floor.material.opacity = 0.25;
    const up = this.#camera.up;
    let lowest = Number.POSITIVE_INFINITY;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) lowest = Math.min(lowest, x * up.x + y * up.y + z * up.z);
    const centre = box.getCenter(new Vector3());
    floor.position.copy(centre).addScaledVector(up, lowest - centre.dot(up));
    floor.quaternion.copy(this.#upright);
    this.#floor = floor;
    this.#scene.add(floor);
  }

  #removeFloor() {
    if (!this.#floor) return;
    this.#scene.remove(this.#floor);
    this.#floor.geometry.dispose();
    this.#floor.material.dispose();
    this.#floor = undefined;
  }

  /** Puts each piece where it is. A piece with no place is not drawn. */
  place(places: Places, moving: boolean) {
    for (const [id, group] of this.#pieces) {
      const at = places[id];
      group.visible = at !== undefined;
      if (!at) continue;
      group.position.set(...at.at_mm);
      group.quaternion.set(...at.turn);
    }
    this.#moving = moving;
    if (!this.#fitted && this.#pieces.size > 0) this.fit();
    else this.draw();
  }

  /** Looks at everything that is drawn. */
  fit() {
    const box = new Box3();
    for (const group of this.#pieces.values()) if (group.visible) box.expandByObject(group);
    if (!box.isEmpty()) {
      const { center, radius } = box.getBoundingSphere(new Sphere());
      this.#centre.copy(center);
      this.#far = Math.max(radius, 5) * 3.2;
      this.#fitted = true;
      this.#lay(box);
    }
    this.draw();
  }

  turn(angle: number, height: number) {
    this.#angle += angle;
    this.#height = Math.max(-1.5, Math.min(1.5, this.#height + height));
    this.draw();
  }

  zoom(by: number) {
    this.#far = Math.max(10, Math.min(20_000, this.#far * by));
    this.draw();
  }

  resize(width: number, height: number) {
    if (width < 1 || height < 1) return;
    this.#renderer.setSize(width, height, false);
    this.#camera.aspect = width / height;
    this.#camera.updateProjectionMatrix();
    this.draw();
  }

  /** Asks for one drawing, however often it is called before it happens. */
  draw() {
    if (this.#waiting) return;
    this.#waiting = requestAnimationFrame((time) => {
      this.#waiting = 0;
      const flat = Math.cos(this.#height);
      this.#camera.position
        .set(Math.sin(this.#angle) * flat, Math.sin(this.#height), Math.cos(this.#angle) * flat)
        .applyQuaternion(this.#upright)
        .multiplyScalar(this.#far)
        .add(this.#centre);
      this.#camera.lookAt(this.#centre);
      this.#renderer.render(this.#scene, this.#camera);
      this.#awake.drawn(time, this.#moving);
      // For tests and measuring: how many drawings there have been.
      const canvas = this.#renderer.domElement;
      canvas.dataset.drawn = String(Number(canvas.dataset.drawn ?? 0) + 1);
    });
  }

  #clear() {
    for (const group of this.#pieces.values()) {
      this.#scene.remove(group);
      for (const child of group.children) (child as Mesh).geometry.dispose();
    }
    this.#pieces.clear();
    this.#removeFloor();
  }

  dispose() {
    this.#unlisten();
    cancelAnimationFrame(this.#waiting);
    this.#clear();
    this.#solid.dispose();
    this.#edge.dispose();
    this.#clash.dispose();
    for (const material of this.#colours.values()) material.dispose();
    this.#renderer.dispose();
    this.#renderer.forceContextLoss();
  }
}
