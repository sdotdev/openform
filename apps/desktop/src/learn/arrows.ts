// Arrows with labels over the 3D picture. An arrow to a piece ends where that
// piece is seen and nothing is in front of it. One to a pin ends at the place that
// the project gives, and nowhere when it gives none.
import {
  Box3,
  Color,
  type Group,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Raycaster,
  type Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { Cut } from "../twin/cut";
import { layout } from "./layout";

/** What an arrow points at: a piece, or a place on it. */
export interface Target {
  key: string;
  piece: string;
  label: string;
  /** In the piece's own space, in millimetres. */
  at_mm?: readonly [number, number, number] | undefined;
}

/** Why there is no arrow, or that it ends behind something. */
export type Missing = "out_of_sight" | "behind" | "no_room";

export interface Picture {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  pieces: ReadonlyMap<string, Group>;
  /** What takes a side of the pieces away, when the picture is cut open. */
  cut: Cut;
  /** Whether other things are seen through this one. */
  clear: (piece: Group) => boolean;
}

/** The picture in which it looks for a place to point at is this wide at most, in pixels. */
const WIDE = 320;
/** How deep in its own part a pin's place may lie and still be in sight, in millimetres. */
const SUNK = 3;
/** While pieces move, or the view turns, a new place is looked for this often, in ms. */
const AGAIN = 250;
const SVG = "http://www.w3.org/2000/svg";

interface Arrow {
  target: Target;
  label: HTMLElement;
  lines: SVGElement[];
  head: SVGElement;
  size: { width: number; height: number };
  /** Where it ends, in the piece's own space. */
  end?: Vector3 | undefined;
  /** Whether that place has something in front of it. */
  behind: boolean;
}

export class Arrows {
  readonly #host: HTMLElement;
  readonly #svg: SVGElement;
  readonly #told: (missing: ReadonlyMap<string, Missing>) => void;
  readonly #arrows: Arrow[];
  #said = "";
  /** How wide the picture was when the labels were measured. */
  #measured = 0;
  #aimed = Number.NEGATIVE_INFINITY;
  #again: ReturnType<typeof setTimeout> | undefined;
  #buffer: WebGLRenderTarget | undefined;
  readonly #marks: MeshBasicMaterial[] = [];

  constructor(host: HTMLElement, targets: readonly Target[], told: (missing: ReadonlyMap<string, Missing>) => void) {
    this.#host = host;
    this.#told = told;
    this.#svg = document.createElementNS(SVG, "svg");
    host.append(this.#svg);
    this.#arrows = targets.map((target) => this.#make(target));
  }

  #make(target: Target): Arrow {
    const label = document.createElement("b");
    label.textContent = target.label;
    this.#host.append(label);
    // The edge in the colour of the ground, and the ink on it.
    const lines = ["edge", "ink"].map((name) => {
      const line = document.createElementNS(SVG, "line");
      line.setAttribute("class", name);
      return line;
    });
    const head = document.createElementNS(SVG, "polygon");
    head.dataset.arrow = target.key;
    this.#svg.append(...lines, head);
    return { target, label, lines, head, size: { width: 0, height: 0 }, behind: false };
  }

  /** Called after each drawing. `redraw` asks for one more. */
  drawn(picture: Picture, redraw: () => void) {
    const { clientWidth: width, clientHeight: height } = picture.renderer.domElement;
    if (width < 1 || height < 1) return;
    if (width !== this.#measured) {
      this.#measured = width;
      // How wide a label may be goes with the picture. One that is hidden has no size.
      for (const { label } of this.#arrows) label.removeAttribute("hidden");
      for (const { label, size } of this.#arrows) [size.width, size.height] = [label.offsetWidth, label.offsetHeight];
    }
    const now = performance.now();
    if (now - this.#aimed >= AGAIN) {
      this.#aim(picture, width, height);
      this.#aimed = now;
    } else {
      // The last drawing of a movement comes too soon to be looked at, so there is one more.
      this.#again ??= setTimeout(
        () => {
          this.#again = undefined;
          redraw();
        },
        AGAIN - (now - this.#aimed),
      );
    }
    this.#say(this.#lay(picture, width, height));
  }

  /** Finds where each arrow ends. */
  #aim(picture: Picture, width: number, height: number) {
    const { pieces, clear, camera, cut } = picture;
    camera.updateMatrixWorld();
    const shown = [...pieces].filter(([, group]) => group.visible);
    const solid = shown.filter(([, group]) => !clear(group));
    const at = new Map(shown.map(([id, group]) => [id, group]));
    const whole: [Arrow, Group][] = [];
    for (const arrow of this.#arrows) {
      const group = at.get(arrow.target.piece);
      if (!group) arrow.end = undefined;
      else if (arrow.target.at_mm) {
        const place = new Vector3(...arrow.target.at_mm);
        // Of what was cut away, nothing is in the picture.
        arrow.end = cut.takes(group.localToWorld(place.clone())) ? undefined : place;
        arrow.behind = isBehind(place, group, shown, picture);
      } else whole.push([arrow, group]);
    }
    // What is seen through hides nothing. What is itself seen through is looked for apart.
    const through = whole.filter(([, group]) => clear(group));
    const others = whole.filter(([, group]) => !clear(group));
    if (others.length) this.#find(picture, others, solid, width, height);
    for (const one of through) this.#find(picture, [one], [...solid, [one[0].target.piece, one[1]]], width, height);
  }

  /** Draws each piece in a colour of its own, and takes the spot of each that has most of the piece around it. */
  #find(
    { renderer, scene, camera, cut }: Picture,
    wanted: readonly [Arrow, Group][],
    among: readonly [string, Group][],
    width: number,
    height: number,
  ) {
    const w = Math.max(1, Math.round(Math.min(WIDE, width)));
    const h = Math.max(1, Math.round((w * height) / width));
    // The face of a cut is filled by counting, as in the picture itself.
    this.#buffer ??= new WebGLRenderTarget(w, h, { stencilBuffer: true });
    this.#buffer.setSize(w, h);
    const hidden = scene.children.filter((child) => child.visible);
    const before = new Map<Mesh, Mesh["material"]>();
    for (const child of hidden) child.visible = false;
    const lines: Group["children"] = [];
    for (const [i, [, group]] of among.entries()) {
      group.visible = true;
      for (const child of group.children) {
        if (child instanceof Mesh) {
          before.set(child, child.material);
          child.material = this.#mark(i + 1);
        } else if (child.visible) {
          child.visible = false;
          lines.push(child);
        }
      }
    }
    // The faces of a cut hide what is behind them, also those of a piece that is itself seen through.
    cut.caps.visible = true;
    const unmark = cut.mark((id) => this.#mark(among.findIndex(([one]) => one === id) + 1).color);
    for (const mark of this.#marks) if (mark) mark.clippingPlanes = cut.planes;
    const pixels = new Uint8Array(4 * w * h);
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.#buffer);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(this.#buffer, 0, 0, w, h, pixels);
    renderer.setRenderTarget(target);
    unmark();
    cut.caps.visible = false;
    for (const [mesh, material] of before) mesh.material = material;
    for (const line of lines) line.visible = true;
    for (const [, group] of among) group.visible = false;
    for (const child of hidden) child.visible = true;

    for (const [arrow, group] of wanted) {
      const id = among.findIndex(([, one]) => one === group) + 1;
      const inside = depths(pixels, id, w, h);
      // The same spot as before, as long as it is in sight, so that the arrow does not jump about.
      const last = arrow.end && group.localToWorld(arrow.end.clone()).project(camera);
      if (last && Math.abs(last.x) < 1 && Math.abs(last.y) < 1) {
        const [x, y] = [Math.floor(((last.x + 1) / 2) * w), Math.floor(((last.y + 1) / 2) * h)];
        if ((inside[y * w + x] ?? 0) >= 2) continue;
      }
      arrow.end = undefined;
      const spot = deepest(inside, w);
      if (spot) {
        const ray = new Raycaster();
        ray.setFromCamera(new Vector2((2 * (spot.x + 0.5)) / w - 1, (2 * (spot.y + 0.5)) / h - 1), camera);
        const hit = cut.meets(ray, group);
        // A hair past the cut, or it would count as taken away.
        const far = hit && hit.distance + (hit.face ? 0.01 : 0);
        if (far) arrow.end = group.worldToLocal(ray.ray.at(far, new Vector3()));
      }
    }
  }

  #mark(id: number) {
    // Not `setHex`, which would change the figures into another space of colours.
    const made =
      this.#marks[id] ??
      new MeshBasicMaterial({ color: new Color().setRGB((id % 256) / 255, Math.floor(id / 256) / 255, 0) });
    this.#marks[id] = made;
    return made;
  }

  /** Puts each label beside the picture's pieces, and its arrow from there to where it ends. Gives back what it left out. */
  #lay({ camera, pieces }: Picture, width: number, height: number) {
    const ends = new Map<string, { x: number; y: number }>();
    for (const { target, end } of this.#arrows) {
      const group = pieces.get(target.piece);
      if (!end || !group?.visible) continue;
      const on = group.localToWorld(end.clone()).project(camera);
      if (Math.abs(on.x) <= 1 && Math.abs(on.y) <= 1 && on.z < 1)
        ends.set(target.key, { x: ((on.x + 1) / 2) * width, y: ((1 - on.y) / 2) * height });
    }
    // The product as it stands in the picture, from side to side.
    const box = new Box3();
    for (const group of pieces.values()) if (group.visible) box.expandByObject(group);
    const { min, max } = box;
    const xs = [min.x, max.x].flatMap((x) =>
      [min.y, max.y].flatMap((y) =>
        [min.z, max.z].map((z) => ((new Vector3(x, y, z).project(camera).x + 1) / 2) * width),
      ),
    );
    const placed = new Map(
      layout(
        this.#arrows.flatMap(({ target: { key }, size }) => {
          const end = ends.get(key);
          return end ? [{ key, ...end, ...size }] : [];
        }),
        { left: Math.min(...xs), right: Math.max(...xs) },
        width,
        height,
      ).map((p) => [p.key, p]),
    );
    const missing = new Map<string, Missing>();
    for (const { target, label, lines, head, behind } of this.#arrows) {
      const end = ends.get(target.key);
      const spot = placed.get(target.key);
      const shown = end !== undefined && spot !== undefined;
      if (!end) missing.set(target.key, "out_of_sight");
      else if (!spot) missing.set(target.key, "no_room");
      else if (behind) missing.set(target.key, "behind");
      for (const part of [label, head, ...lines]) part.toggleAttribute("hidden", !shown);
      if (!shown) continue;
      label.style.left = `${spot.left}px`;
      label.style.top = `${spot.top}px`;
      const way = Math.atan2(end.y - spot.from.y, end.x - spot.from.x);
      const back = (turn: number, by: number) =>
        `${end.x - by * Math.cos(way + turn)},${end.y - by * Math.sin(way + turn)}`;
      for (const line of lines) {
        line.setAttribute("x1", String(spot.from.x));
        line.setAttribute("y1", String(spot.from.y));
        line.setAttribute("x2", String(end.x - 6 * Math.cos(way)));
        line.setAttribute("y2", String(end.y - 6 * Math.sin(way)));
        line.toggleAttribute("data-behind", behind);
      }
      head.setAttribute("points", `${end.x},${end.y} ${back(0.4, 10)} ${back(-0.4, 10)}`);
    }
    return missing;
  }

  #say(missing: ReadonlyMap<string, Missing>) {
    const words = [...missing].join("\n");
    if (words === this.#said) return;
    this.#said = words;
    this.#told(missing);
  }

  dispose() {
    clearTimeout(this.#again);
    for (const { label } of this.#arrows) label.remove();
    this.#svg.remove();
    this.#buffer?.dispose();
    for (const mark of this.#marks) mark?.dispose();
  }
}

/** Whether something that cannot be seen through is in front of this place. */
function isBehind(
  place: Vector3,
  own: Group,
  shown: readonly [string, Group][],
  { camera, clear, cut }: Pick<Picture, "camera" | "clear" | "cut">,
) {
  const world = own.localToWorld(place.clone());
  const from = camera.getWorldPosition(new Vector3());
  const way = world.clone().sub(from);
  const far = way.length();
  // All of the way, because a cut piece is known by how often a ray goes in and out of it.
  const ray = new Raycaster(from, way.normalize());
  return shown.some(([, group]) => {
    const met = cut.meets(ray, group);
    // The face of a cut is filled, also in a piece that is seen through.
    if (!met || (clear(group) && !met.face)) return false;
    return met.distance < far - (group === own ? SUNK : 0.5);
  });
}

/** For each pixel of a piece, how many steps it is to the nearest that is not of it. */
export function depths(pixels: Uint8Array, id: number, w: number, h: number) {
  const inside = new Uint16Array(w * h);
  const [red, green] = [id % 256, Math.floor(id / 256)];
  // Outside the picture counts as not of it, so an arrow does not end on the very edge.
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : (inside[y * w + x] ?? 0));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (pixels[4 * i + 3] !== 0 && pixels[4 * i] === red && pixels[4 * i + 1] === green)
        inside[i] = 1 + Math.min(at(x - 1, y), at(x, y - 1), at(x - 1, y - 1), at(x + 1, y - 1));
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (inside[i])
        inside[i] = Math.min(
          inside[i] ?? 0,
          1 + Math.min(at(x + 1, y), at(x, y + 1), at(x + 1, y + 1), at(x - 1, y + 1)),
        );
    }
  return inside;
}

/** The pixel furthest inside, and of equal ones the nearest to their middle. */
export function deepest(inside: Uint16Array, w: number) {
  let most = 0;
  let same: number[] = [];
  for (const [i, depth] of inside.entries()) {
    if (depth === 0 || depth < most) continue;
    if (depth > most) [most, same] = [depth, []];
    same.push(i);
  }
  if (!same.length) return undefined;
  const mean = (of: (i: number) => number) => same.reduce((sum, i) => sum + of(i), 0) / same.length;
  const [x, y] = [mean((i) => i % w), mean((i) => Math.floor(i / w))];
  const off = (i: number) => Math.hypot((i % w) - x, Math.floor(i / w) - y);
  const best = same.reduce((a, b) => (off(b) < off(a) ? b : a));
  return { x: best % w, y: Math.floor(best / w) };
}
