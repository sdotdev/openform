// The 3D view: the solids of each part, at the places it is given. It draws only
// when something changed, from one loop.
import type { PartsSurface } from "@openform/crew/parts";
import { sceneSurface } from "@openform/crew/three";
import {
  Awake,
  type Frame,
  type Lit,
  leastBlocked,
  reachOf,
  type Solid,
  THROWN_WAYS,
  type Thrown,
  travel,
  wayIn,
  waysIn,
} from "@openform/twin";
import {
  AdditiveBlending,
  AmbientLight,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CubicBezierCurve3,
  CurvePath,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineCurve3,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  Sphere,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { Arrows, type Missing, type Target } from "../learn/arrows";
import type { SceneName } from "./camera";
import { Cut } from "./cut";
import { DRAWN } from "./drawn";
import { extent } from "./extent";
import type { Control } from "./hands";
import { splitMoving } from "./moving";
import { Staging } from "./staging";
import { surroundings } from "./surroundings";
import { clearest, wireWays } from "./wire-path";

export interface Piece {
  /** What a person works on it, if anything: that solid of its shape is drawn apart, to move it. */
  control?: Control | undefined;
  /** The push button this is fixed to, and goes down with. */
  rides?: string | undefined;
  id: string;
  solids: Solid[];
  /** Its true surface as triangles, drawn in place of the solids. */
  mesh?: Mesh3d | undefined;
  /** By what it is made of. */
  colour?: number | undefined;
  /** Which tone tells it apart, when nothing is known of what it is made of. */
  tone?: number | undefined;
  /** A bought part is nearly solid. Others are seen through more, so that what is in them shows. */
  bought?: boolean | undefined;
}

/** A wire of the picture: each end is a piece, and a point of it where the pin's place is known. */
export interface Lead {
  from: { id: string; at?: readonly number[] | undefined };
  to: { id: string; at?: readonly number[] | undefined };
  /** Points it goes through: in the product's coordinates, or in those of the piece it is `on`. */
  via?: readonly { on?: string; at: readonly number[] }[] | undefined;
  colour: number;
}

/** Thickness of a drawn wire, in mm. */
const WIRE_MM = 0.6;
/** Thickness of a drawn band or string, in mm. */
const LINE_MM = 0.9;

/** How many tones tell pieces apart: `--part-1` and on in the theme. */
const TONES = 6;

/** Where the picture is cut open: across the width, the height or the depth, as a share of it from 0 to 1. */
export interface Section {
  across: "width" | "height" | "depth";
  share: number;
  /** Takes away the other side. */
  other: boolean;
}

/** How far along the product it is cut open, with the direction that the figures are for. */
export interface CutAt {
  across: Section["across"];
  at_mm: number;
  of_mm: number;
}

export interface Mesh3d {
  positions: Float32Array;
  /** Null when every triangle is flat. */
  normals: Float32Array | null;
  triangles: Uint32Array;
  /** Which triangles have which colour, in order. Null means the colour of what it is made of. */
  colours: { triangles: number; colour: string | null }[];
}

export type Places = Frame["places"];

/** Grey that material colours are mixed towards, so that the lines carry the drawing. */
const DIM = 0x5a616c;
/** Two faces that meet at a larger angle than this have a line between them, in degrees. Curves are drawn in finer steps. */
const SHARP = 20;
/** The most points kept of one piece's path. */
const TRAIL = 600;
/** How far a piece must go, in millimetres, to add a point to its path. */
const STEP_MM = 0.5;
/** The most points kept of what a pen has drawn. */
const INK = 40_000;

/** The box around a piece's own shapes, before it is moved to its place. */
function bounds(group: Group): Box3 {
  const box = new Box3();
  for (const child of group.children) {
    if (!(child instanceof Mesh)) continue;
    child.geometry.computeBoundingBox();
    if (child.geometry.boundingBox) box.union(child.geometry.boundingBox);
  }
  return box;
}

function geometry(solid: Solid): BufferGeometry {
  if (solid.solid === "hull") return new ConvexGeometry(solid.points_mm.map((p) => new Vector3(...p)));
  const [x, y, z] = solid.half_mm;
  const box = new BoxGeometry(2 * x, 2 * y, 2 * z);
  if (solid.turn) box.applyQuaternion(new Quaternion(...solid.turn));
  return box.translate(...solid.at_mm);
}

function surface({ positions, normals, triangles, colours }: Mesh3d): BufferGeometry {
  let shape = new BufferGeometry();
  shape.setAttribute("position", new BufferAttribute(positions, 3));
  shape.setIndex(new BufferAttribute(triangles, 1));
  if (normals) shape.setAttribute("normal", new BufferAttribute(normals, 3));
  else {
    // Corners that share a normal would look round.
    const shared = shape;
    shape = shape.toNonIndexed();
    shared.dispose();
    shape.computeVertexNormals();
  }
  let first = 0;
  for (const [at, { triangles: count }] of colours.entries()) {
    shape.addGroup(first, 3 * count, at);
    first += 3 * count;
  }
  return shape;
}

interface Drawn {
  surface: BufferGeometry;
  edges: BufferGeometry;
  /** For what a person works: where it turns. */
  pivot?: [number, number, number];
}

/**
 * The floor's lines, with y up. Each is cut into short pieces: a line that reaches from far in front to far
 * behind the eye is left out by some graphics drivers, which took the floor under the product away.
 */
function grid(span: number, squares: number): BufferGeometry {
  const points: number[] = [];
  const pieces = 32;
  for (let line = 0; line <= squares; line++) {
    const across = (line / squares - 0.5) * span;
    for (let piece = 0; piece < pieces; piece++) {
      const [from, to] = [(piece / pieces - 0.5) * span, ((piece + 1) / pieces - 0.5) * span];
      points.push(from, 0, across, to, 0, across, across, 0, from, across, 0, to);
    }
  }
  return new BufferGeometry().setAttribute("position", new Float32BufferAttribute(points, 3));
}

/** How far a stick tilts from one end to the other. */
const STICK_TILT = 0.9;
const UP_OF_PART = new Vector3(0, 0, 1);

/** What a piece looks like. Copies of one part have the same object here. */
const looks = ({ mesh, solids }: Piece): Mesh3d | Solid[] => mesh ?? solids;

const AXES = { width: "x", height: "y", depth: "z" } as const;

const first = <T>(one: T | T[]): T => (Array.isArray(one) ? (one[0] as T) : one);

const same = (a: Piece, b: Piece | undefined) =>
  a.id === b?.id &&
  a.control === b.control &&
  a.rides === b.rides &&
  a.colour === b.colour &&
  a.tone === b.tone &&
  a.bought === b.bought &&
  looks(a) === looks(b);

/** One showing of pieces going in: how long they travel, and how long they then stay, in ms. */
const ARRIVING = 1400;
const ARRIVED = 1400;

/** As low as the eye may be left over a flat product, in radians. Level with it, only a thin line is seen. */
const LOWEST = 0.22;

/** How much further away the eye must be, so that a picture higher than it is wide holds all of it. */
const narrow = ({ fov, aspect }: PerspectiveCamera) => {
  const half = Math.tan((fov * Math.PI) / 360);
  return Math.max(1, Math.sin(Math.atan(half)) / Math.sin(Math.atan(half * aspect)));
};

/** How long it takes to move the pieces apart, or together, in ms. */
const PARTING = 500;

export interface Glow {
  /** As CSS writes it. */
  colour: string;
  /** From 0 to 1. */
  strength: number;
}

/** A shape that a light draws on the ground. */
export interface Throw extends Thrown {
  colour: string;
  on: boolean;
}

/** Two chevrons that point to the right of the picture. */
/** How much bigger than the shape its sheet of light is, so that the glow has somewhere to fade out. */
const SPILL = 1.4;

/** Two chevrons pointing +x, as light: a soft-edged shape with a glow and a faint pool around it. */
function chevrons() {
  const canvas = document.createElement("canvas");
  canvas.width = 160 * SPILL;
  canvas.height = 128 * SPILL;
  const to = canvas.getContext("2d");
  if (!to) return new CanvasTexture(canvas);
  const pool = to.createRadialGradient(112, 90, 0, 112, 90, 90);
  pool.addColorStop(0, "rgba(255,255,255,0.14)");
  pool.addColorStop(1, "rgba(255,255,255,0)");
  to.fillStyle = pool;
  to.fillRect(0, 0, canvas.width, canvas.height);
  to.translate(32, 26);
  to.shadowColor = "white";
  // A wide faint bloom, then the core, its edge softened as a lens at that distance leaves it.
  for (const [width, alpha, blur] of [
    [34, 0.18, 22],
    [22, 0.55, 8],
    [15, 0.9, 5],
  ] as const) {
    to.strokeStyle = `rgba(255,255,255,${alpha})`;
    to.lineWidth = width;
    to.shadowBlur = blur;
    for (const x of [18, 84]) {
      to.beginPath();
      to.moveTo(x, 12);
      to.lineTo(x + 52, 64);
      to.lineTo(x, 116);
      to.stroke();
    }
  }
  return new CanvasTexture(canvas);
}

/**
 * The sheet of light one shape makes on the ground, with the faint beam down to it, in the ground's
 * own frame around the middle of the shape. The far side is wider and dimmer, as a slanted
 * projection leaves it.
 */
function cast(t: Throw, map: CanvasTexture) {
  const sheet = new PlaneGeometry(t.width * SPILL, t.width * 0.8 * SPILL, 16, 16);
  sheet.rotateZ((THROWN_WAYS.indexOf(t.points) * Math.PI) / 2);
  const away = Math.hypot(t.x, t.y);
  const [ux, uy] = away > 0 ? [t.x / away, t.y / away] : [0, 0];
  const at = sheet.getAttribute("position");
  const light = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const [x, y] = [at.getX(i), at.getY(i)];
    const along = x * ux + y * uy;
    // How much further from the light this spot is than the middle: 1 right under it.
    const far = away > t.width ? (away + along) / away : 1;
    at.setXY(i, along * ux + (x - along * ux) * far, along * uy + (y - along * uy) * far);
    light.fill(1 / (far * far), i * 3, i * 3 + 3);
  }
  sheet.setAttribute("color", new BufferAttribute(light, 3));
  const glow = {
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexColors: true,
  };
  const mesh = new Mesh(sheet, new MeshBasicMaterial({ ...glow, map }));

  // The beam: from the light to the corners of the shape, gone by the time it reaches the ground,
  // where the shape itself takes over.
  const corners = [0, 16, at.count - 1, at.count - 17].map((i) => [at.getX(i) / SPILL, at.getY(i) / SPILL, 0]);
  const sides = corners.flatMap((c, i) => [[-t.x, -t.y, t.height], c, corners[(i + 1) % 4] ?? c]);
  const beam = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(sides.flat(), 3));
  beam.setAttribute(
    "color",
    new Float32BufferAttribute(
      sides.flatMap((_, i) => (i % 3 ? [0, 0, 0] : [1, 1, 1])),
      3,
    ),
  );
  mesh.add(new Mesh(beam, new MeshBasicMaterial({ ...glow, opacity: 0.1 })));
  return mesh;
}

/** A round spot that fades towards its edge. */
function spot() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const to = canvas.getContext("2d");
  if (to) {
    const fade = to.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, "rgba(255,255,255,1)");
    fade.addColorStop(0.2, "rgba(255,255,255,0.7)");
    fade.addColorStop(1, "rgba(255,255,255,0)");
    to.fillStyle = fade;
    to.fillRect(0, 0, 64, 64);
  }
  return new CanvasTexture(canvas);
}

/** A wire by what it joins, to tell a new one from those already there. */
const named = ({ from, to, colour }: Lead) => JSON.stringify([from, to, colour]);

export interface Hand {
  hand: number;
  id: string;
  x: number;
  y: number;
  /** It has hold of its piece. */
  held?: boolean;
  /** The other end, for a hand that lays a wire. */
  to?: string;
}

export class View {
  readonly #staging = new Staging();
  /** New wires are laid like new pieces, each once what it joins stands there. */
  readonly #stringing = new Staging();
  readonly #unstrung = new Set<string>();
  /** Pieces that the staging hid, to be shown again at their turn. */
  readonly #hidden = new Set<string>();
  #hands: ((hands: Hand[]) => void) | undefined;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(40, 1, 1, 100_000);
  readonly #pieces = new Map<string, Group>();
  readonly #thrown = new Map<string, Mesh<PlaneGeometry, MeshBasicMaterial>>();
  #chevrons: CanvasTexture | undefined;
  #threwAt = "[]";
  readonly #faces = new Map<string, Mesh<PlaneGeometry, MeshBasicMaterial>>();
  /** Whether every piece has its own triangles, with their colours, and not only rough solids. */
  #whole = false;
  #shown: readonly Piece[] = [];
  /** Finding the edges of a detailed part takes long, so its copies share them, and they are kept as long as it is shown. */
  #drawn = new Map<Mesh3d | Solid[], Drawn[]>();
  /** Parts of nothing known, one tone each, solid or seen through. */
  readonly #tones = new Map<string, MeshLambertMaterial>();
  /** For the pieces around those that are looked for. */
  readonly #faint = new MeshLambertMaterial({ color: DIM, transparent: true, opacity: 0.08, depthWrite: false });
  readonly #edge = new LineBasicMaterial({ transparent: true, opacity: 0.6 });
  readonly #wires = new Group();
  readonly #strings = new Group();
  #strung = "";
  readonly #cores = new Map<number, MeshLambertMaterial>();
  #leads: readonly Lead[] = [];
  #wired = "";
  #through = false;
  readonly #ring = new LineBasicMaterial({ color: 0x4d8dff });
  /** Colours as the things are, not greyed for the lines to carry. */
  vivid = false;
  /** Set on a view that is only looked through by the product's cameras: it draws nothing of its own. */
  eyes = false;
  #around: { name: SceneName; group: Group; sky: Color } | undefined;
  /** Dimension lines, the ground and the paths pieces have taken. */
  readonly #measure = new LineBasicMaterial();
  readonly #path = new LineBasicMaterial({ transparent: true, opacity: 0.7 });
  /** Where each piece has been in this run. */
  readonly #trails = new Map<string, { points: Vector3[]; line: Line; down?: Vector3 | undefined }>();
  readonly #inked = new LineBasicMaterial({ color: 0x14532d });
  readonly #dimensions: { line: LineSegments; label: HTMLElement; at: Vector3 }[] = [];
  readonly #labels: HTMLElement;
  readonly #theme: MutationObserver;
  readonly #sized: (words: string) => void;
  /** What the floor was last laid under. */
  #under: Box3 | undefined;
  /** For the two pieces of a clash. */
  readonly #clash = new MeshLambertMaterial({ color: 0xe5484d, emissive: 0x4a0d10 });
  /** For the pieces that were picked, here, in the list or in the Run panel. */
  readonly #picked = new MeshLambertMaterial({ color: 0x3b82f6, emissive: 0x10306b });
  #touched: ReadonlySet<string> = new Set();
  /** The halo of each light that is on. It is not part of its piece, so that it takes no room in the view. */
  readonly #halos = new Map<string, Sprite>();
  #halo: Texture | undefined;
  #lit: ReadonlySet<string> = new Set();
  /** Whether the pieces that are not lit step back. */
  #alone = false;
  /** Where the eye was before the pieces were moved apart. */
  #before: { centre: Vector3; far: number; reach: number } | undefined;
  /** How far from the middle the view has made room for. */
  #reach = 0;
  /** One for each colour of material. */
  readonly #colours = new Map<number, MeshLambertMaterial>();
  #floor: LineSegments<BufferGeometry, LineBasicMaterial> | undefined;
  #walls: LineSegments | undefined;
  readonly #cut = new Cut();
  #section: Section | undefined;
  /** How far the pieces are moved apart, from 0 to 1, as drawn now. */
  #apart = 0;
  /** Where they are on the way to, and the frame that takes them there. */
  #wanted = 0;
  #parting = 0;
  #arriving = 0;
  /** The room that the product takes as designed, along its own axes. Sections keep to it while a run moves the pieces. */
  #home = new Box3();
  #places: Places = {};
  /** How a product that drives has moved, which the points a wire goes through move with. */
  #driven: Frame["driven"];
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
  readonly #watching = new Set<() => void>();
  #arrows: Arrows | undefined;
  /** The handles that move or turn one piece by hand, made when first asked for. */
  #handles: TransformControls | undefined;
  #handled: ((id: string, pose: Places[string]) => void) | undefined;
  readonly #unlisten: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    pixel: HTMLElement,
    labels: HTMLElement,
    up: readonly [number, number, number],
    lost: (lost: boolean) => void,
    sized: (words: string) => void,
  ) {
    this.#sized = sized;
    this.#renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      stencil: true,
      powerPreference: "low-power",
    });
    this.#renderer.localClippingEnabled = true;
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
    this.#labels = labels;
    this.#ink();
    this.#theme = new MutationObserver(() => {
      this.#ink();
      // A grid keeps the colour it was made with, so it is laid again.
      if (this.#under) this.#lay(this.#under);
      this.draw();
    });
    this.#theme.observe(document.documentElement, { attributeFilter: ["class"] });
    const axis = new Vector3(...up).normalize();
    this.#upright = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis);
    this.#camera.up.copy(axis);
    const sun = new DirectionalLight(0xffffff, 2);
    sun.position.set(1, 2, 1.5).applyQuaternion(this.#upright);
    this.#scene.add(new AmbientLight(0xffffff, 1.2), sun, this.#cut.caps, this.#wires, this.#strings);
  }

  /** Takes the line colours from the theme. */
  #ink() {
    const style = getComputedStyle(document.documentElement);
    const token = (name: string, otherwise: string) => style.getPropertyValue(name).trim() || otherwise;
    this.#edge.color.set(token("--ink", "#c9ced8"));
    this.#measure.color.set(token("--line", "#6b7280"));
    this.#path.color.set(token("--ink", "#c9ced8"));
    for (const [key, material] of this.#tones) material.color.set(token(`--part-${key.split(" ")[0]}`, "#8a919c"));
  }

  #tone(tone: number, bought: boolean) {
    const key = `${(tone % TONES) + 1} ${bought}`;
    let made = this.#tones.get(key);
    if (!made) {
      made = new MeshLambertMaterial({ transparent: true, opacity: bought ? 0.85 : 0.45, depthWrite: false });
      made.clippingPlanes = this.#cut.planes;
      this.#thin(made);
      this.#tones.set(key, made);
      this.#ink();
    }
    return made;
  }

  /** Gives the pieces to draw. The same ones again change nothing, so the view stays where the user turned it. */
  show(pieces: readonly Piece[], building = false) {
    // A piece that is drawn anew is another object, so the handles are put on again after this.
    this.#handles?.detach();
    if (pieces.length === this.#shown.length && pieces.every((p, at) => same(p, this.#shown[at]))) return;
    // What is new or has another shape, to be put in while the user watches.
    const old = new Map(this.#shown.map((p) => [p.id, looks(p)]));
    const fresh = pieces.filter((p) => old.get(p.id) !== looks(p)).map((p) => p.id);
    const before = this.#drawn;
    this.#drawn = new Map();
    this.#clear();
    this.#shown = pieces;
    this.#whole = pieces.length > 0 && pieces.every((p) => p.mesh);
    for (const piece of pieces) {
      const { id, solids, mesh, colour, tone = 0, bought = false } = piece;
      const look = looks(piece);
      const drawn =
        this.#drawn.get(look) ??
        before.get(look) ??
        ((): Drawn[] => {
          const split = piece.control && mesh ? splitMoving(mesh) : undefined;
          const surfaces = split
            ? [surface(split.still), surface(split.moving)]
            : mesh
              ? [surface(mesh)]
              : solids.map(geometry);
          return surfaces.map((s, n) => ({
            surface: s,
            edges: new EdgesGeometry(s, SHARP),
            ...(split && n === 1 && { pivot: split.pivot }),
          }));
        })();
      this.#drawn.set(look, drawn);
      before.delete(look);
      const group = new Group();
      const material = colour === undefined ? this.#tone(tone, bought) : this.#colour(colour);
      // A colour that the file gives counts before that of the material.
      const own = mesh?.colours.map((c) =>
        c.colour ? this.#colour(Number.parseInt(c.colour.slice(1), 16)) : material,
      );
      group.userData.material = own ?? material;
      group.userData.control = piece.control;
      group.userData.rides = piece.rides;
      for (const { surface, edges, pivot } of drawn) {
        const both = [new Mesh(surface, group.userData.material), new LineSegments(edges, this.#edge)];
        if (pivot) for (const one of both) one.userData.pivot = new Vector3(...pivot);
        group.add(...both);
      }
      group.visible = false;
      this.#pieces.set(id, group);
      this.#scene.add(group);
    }
    this.#forget(before);
    this.#home.makeEmpty();
    this.#cutAgain();
    this.#fitted = false;
    // For tests: how often there was something else to draw.
    const { dataset } = this.#renderer.domElement;
    dataset.shown = String(Number(dataset.shown ?? 0) + 1);
    if (building && fresh.length && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.#staging.add(fresh, performance.now());
      // For tests: how many pieces were put in while the user watched.
      dataset.built = String(Number(dataset.built ?? 0) + fresh.length);
    }
    this.draw();
  }

  /** Where the hands that put new pieces in are, in pixels of the picture. */
  onHands(told: (hands: Hand[]) => void) {
    this.#hands = told;
    return () => {
      this.#hands = undefined;
    };
  }

  /** Just before a drawing: hides what waits, and holds back what is on its way in. */
  #stage(now: number) {
    const { waiting, turns } = this.#staging.at(now);
    const up = this.#camera.up.clone().normalize();
    const far = this.#far * 0.18;
    const { clientWidth, clientHeight } = this.#renderer.domElement;
    const hands: Hand[] = [];
    for (const [id, group] of this.#pieces) {
      const at = this.#places[id];
      if (at) group.position.set(...at.at_mm);
      if (this.#hidden.delete(id)) group.visible = true;
      if (waiting.has(id) && group.visible) {
        group.visible = false;
        this.#hidden.add(id);
      }
    }
    for (const { id, hand, place } of turns) {
      const group = this.#pieces.get(id);
      if (!group || !this.#places[id]) continue;
      const eased = 1 - (1 - place) ** 3;
      group.position.addScaledVector(up, far * (1 - eased));
      group.updateMatrixWorld();
      const on = new Box3().setFromObject(group).getCenter(new Vector3()).project(this.#camera);
      // The cursor glides there ahead of the piece setting off, and then holds it.
      hands.push({
        hand,
        id,
        held: place > 0,
        x: ((on.x + 1) / 2) * clientWidth,
        y: ((1 - on.y) / 2) * clientHeight,
      });
    }
    this.#string(now, new Set([...waiting, ...turns.map((t) => t.id)]), hands);
    this.#hands?.(hands);
    if (this.#staging.busy || this.#stringing.busy) requestAnimationFrame(() => this.draw());
  }

  /** Draws each new wire from one end to the other, at the same time as pieces elsewhere are put in. */
  #string(now: number, placing: Set<string>, hands: Hand[]) {
    const ready = this.#leads.filter(
      (lead) => this.#unstrung.has(named(lead)) && !placing.has(lead.from.id) && !placing.has(lead.to.id),
    );
    // A wire has no tube while a piece at its end is still hidden, so they are laid again.
    if (ready.length) this.#wireUp();
    const made = new Set(this.#wires.children.map((mesh) => mesh.name));
    const keys = ready.map(named).filter((key) => made.has(key));
    for (const key of keys) this.#unstrung.delete(key);
    if (keys.length) this.#stringing.add(keys, now);
    const { waiting, turns } = this.#stringing.at(now);
    const { clientWidth, clientHeight } = this.#renderer.domElement;
    for (const mesh of this.#wires.children as Mesh<TubeGeometry>[]) {
      const turn = turns.find((t) => t.id === mesh.name);
      mesh.visible = !this.#unstrung.has(mesh.name) && !waiting.has(mesh.name);
      const { path, tubularSegments, radialSegments } = mesh.geometry.parameters;
      const laid = turn ? Math.round(turn.place * tubularSegments) * radialSegments * 6 : Infinity;
      mesh.geometry.setDrawRange(0, laid);
      if (!turn) continue;
      const on = path.getPointAt(turn.place).project(this.#camera);
      const { from, to } = mesh.userData.lead as Lead;
      hands.push({
        hand: turn.hand,
        id: from.id,
        to: to.id,
        x: ((on.x + 1) / 2) * clientWidth,
        y: ((1 - on.y) / 2) * clientHeight,
      });
    }
  }

  #forget(drawn: Map<unknown, Drawn[]>) {
    for (const { surface, edges } of [...drawn.values()].flat()) {
      surface.dispose();
      edges.dispose();
    }
    drawn.clear();
  }

  #colour(colour: number) {
    const made =
      this.#colours.get(colour) ??
      new MeshLambertMaterial({ color: new Color(colour).lerp(new Color(DIM), this.vivid ? 0.08 : 0.45) });
    this.#colours.set(colour, made);
    made.clippingPlanes = this.#cut.planes;
    this.#thin(made);
    return made;
  }

  /** Tilts, presses, slides or turns what a person works on each part, as the run has it. */
  work(readings: Frame["readings"] | undefined) {
    const seen: string[] = [];
    for (const [id, group] of this.#pieces) {
      const rides = group.userData.rides as string | undefined;
      if (rides) {
        const under = readings?.[rides as keyof object] as Frame["readings"][keyof Frame["readings"]] | undefined;
        const deep = this.#pieces.get(rides)?.userData.control === "key" ? -2 : -0.5;
        const down = under?.kind === "switch" && under.closed ? deep : 0;
        for (const child of group.children) child.position.z = down;
        continue;
      }
      const control = group.userData.control as Control | undefined;
      if (!control) continue;
      const turn = new Quaternion();
      const by = new Vector3();
      const reading = readings?.[id as keyof object] as Frame["readings"][keyof Frame["readings"]] | undefined;
      if (reading?.kind === "joystick") {
        turn.setFromEuler(new Euler(-(reading.y - 0.5) * STICK_TILT, (reading.x - 0.5) * STICK_TILT, 0));
        if (reading.pressed) by.z = -1;
      } else if ((reading?.kind === "switch" || reading?.kind === "power") && reading.closed) {
        if (control === "slide") by.x = 2;
        else by.z = control === "key" ? -2 : -0.5;
      } else if (reading?.kind === "dial") {
        // 270° from end to end, as a knob of this kind turns.
        turn.setFromAxisAngle(UP_OF_PART, (0.5 - reading.share) * 1.5 * Math.PI);
      } else if (reading?.kind === "endless_knob") {
        turn.setFromAxisAngle(UP_OF_PART, -reading.turns * 2 * Math.PI);
        if (reading.pressed) by.z = -0.5;
      }
      for (const child of group.children) {
        const pivot = child.userData.pivot as Vector3 | undefined;
        if (!pivot) continue;
        child.quaternion.copy(turn);
        child.position.copy(pivot).sub(pivot.clone().applyQuaternion(turn)).add(by);
        if (child instanceof Mesh) {
          seen.push(`${id}:${[...turn.toArray().slice(0, 3), ...by.toArray()].map((n) => n.toFixed(2)).join(",")}`);
        }
      }
    }
    // For tests: how each thing that a person works stands.
    this.#renderer.domElement.dataset.worked = seen.join(" ");
    this.draw();
  }

  /** The part's own x and y as they lie on the screen, each a step of one pixel long. */
  axes(id: string): { x: [number, number]; y: [number, number] } {
    const group = this.#pieces.get(id);
    const way = (x: number, y: number, fallback: [number, number]): [number, number] => {
      if (!group) return fallback;
      const from = this.sight(group.localToWorld(new Vector3()).toArray(), [0, 0, 1]);
      const to = this.sight(group.localToWorld(new Vector3(10 * x, 10 * y, 0)).toArray(), [0, 0, 1]);
      const long = Math.hypot(to.x - from.x, to.y - from.y);
      return long > 0.5 ? [(to.x - from.x) / long, (to.y - from.y) / long] : fallback;
    };
    return { x: way(1, 0, [1, 0]), y: way(0, 1, [0, -1]) };
  }

  /** Gives the wires to draw between the pieces. */
  wire(leads: readonly Lead[], building = false) {
    const old = new Set(this.#leads.map(named));
    const fresh = leads.map(named).filter((key) => !old.has(key));
    this.#leads = leads;
    if (building && fresh.length && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const key of fresh) this.#unstrung.add(key);
      // For tests: how many wires were laid while the user watched.
      const { dataset } = this.#renderer.domElement;
      dataset.strung = String(Number(dataset.strung ?? 0) + fresh.length);
    }
    this.#wireUp();
    this.draw();
  }

  /** Which way round the parts each wire with none of its own was last led. */
  readonly #ledBy: number[] = [];

  /** Lays each wire between its two ends where they are now. None are drawn on pieces moved apart. */
  #wireUp(moving = false) {
    const ends = this.#leads.map(({ from, to }) =>
      [from, to].map(({ id, at }) => {
        const group = this.#pieces.get(id);
        if (!group?.visible || this.#apart > 0) return undefined;
        group.updateMatrixWorld();
        // Without a place for the pin, the wire goes to the middle of the piece.
        return at
          ? group.localToWorld(new Vector3(...(at as [number, number, number])))
          : new Box3().setFromObject(group).getCenter(new Vector3());
      }),
    );
    const turn = this.#driven && new Quaternion(...this.#driven.turn);
    const ways = this.#leads.map(({ via }) =>
      via?.map(({ on, at }) => {
        const point = new Vector3(...(at as [number, number, number]));
        const group = on === undefined ? undefined : this.#pieces.get(on);
        if (group) {
          group.updateMatrixWorld();
          return group.localToWorld(point);
        }
        return turn && this.#driven ? point.applyQuaternion(turn).add(new Vector3(...this.#driven.at)) : point;
      }),
    );
    // A wire is led round every part shown, so one of them moved or hidden lays them all again.
    const parts = [...this.#pieces.values()].map((p) => p.visible && [p.position.toArray(), p.quaternion.toArray()]);
    const key = JSON.stringify([ends, ways, this.#leads, moving, parts]);
    if (key === this.#wired) return;
    this.#wired = key;
    for (const mesh of this.#wires.children as Mesh[]) mesh.geometry.dispose();
    this.#wires.clear();
    const up = this.#camera.up.clone().normalize();
    for (const [n, { colour }] of this.#leads.entries()) {
      const via = ways[n];
      const [a, b] = ends[n] as (Vector3 | undefined)[];
      if (!a || !b) continue;
      // A wire with a way runs straight through its points. One with none arcs from pin to pin, or is led
      // round what the arc would go through.
      let points = via?.length ? [a, ...via, b] : undefined;
      if (!points) {
        const [from, to] = [this.#leads[n]!.from.id, this.#leads[n]!.to.id].map((id) => this.#pieces.get(id)!);
        const pieces = [...this.#pieces.values()].filter((piece) => piece.visible);
        const [near, far] = [
          { pin: a, piece: from! },
          { pin: b, piece: to! },
        ];
        const round = wireWays(near, far, up, pieces);
        // While the product moves, the way that was found at rest is kept: looking again is too slow.
        if (!moving) this.#ledBy[n] = clearest(round, near, far, pieces);
        const at = this.#ledBy[n] ?? 0;
        if (at > 0) points = round[at];
      }
      const path = new CurvePath<Vector3>();
      if (points) {
        for (let at = 1; at < points.length; at++) {
          path.add(new LineCurve3(points[at - 1] as Vector3, points[at] as Vector3));
        }
      } else {
        const lift = up.clone().multiplyScalar(4 + a.distanceTo(b) * 0.15);
        path.add(new CubicBezierCurve3(a, a.clone().add(lift), b.clone().add(lift), b));
      }
      let material = this.#cores.get(colour);
      if (!material) {
        material = new MeshLambertMaterial({ color: colour });
        this.#cores.set(colour, material);
      }
      material.clippingPlanes = this.#cut.planes;
      const mesh = new Mesh(new TubeGeometry(path, 24 * path.curves.length, WIRE_MM, 8), material);
      mesh.name = named(this.#leads[n]!);
      mesh.userData.lead = this.#leads[n];
      this.#wires.add(mesh);
    }
    // For tests: how many wires are in the picture.
    this.#renderer.domElement.dataset.wires = String(this.#wires.children.length);
  }

  /** Lays the rubber bands, strings and springs along the way each runs now, in the product's space. */
  strings(ways: readonly { points: readonly (readonly number[])[]; colour: number }[]) {
    const key = JSON.stringify(ways);
    if (key === this.#strung) return;
    this.#strung = key;
    for (const mesh of this.#strings.children as Mesh[]) mesh.geometry.dispose();
    this.#strings.clear();
    for (const { points, colour } of this.#apart > 0 ? [] : ways) {
      const path = new CurvePath<Vector3>();
      const spots = points.map((p) => new Vector3(...(p as [number, number, number])));
      for (let at = 1; at < spots.length; at++) {
        path.add(new LineCurve3(spots[at - 1] as Vector3, spots[at] as Vector3));
      }
      if (!path.curves.length) continue;
      let material = this.#cores.get(colour);
      if (!material) {
        material = new MeshLambertMaterial({ color: colour });
        this.#cores.set(colour, material);
      }
      material.clippingPlanes = this.#cut.planes;
      this.#strings.add(new Mesh(new TubeGeometry(path, 24 * path.curves.length, LINE_MM, 8), material));
    }
    // For tests: how many lines are in the picture.
    this.#renderer.domElement.dataset.lines = String(this.#strings.children.length);
    this.draw();
  }

  /** Makes every piece faint, so that wires and whatever else is inside can be seen. */
  seeThrough(on: boolean) {
    if (on === this.#through) return;
    this.#through = on;
    for (const material of [...this.#tones.values(), ...this.#colours.values(), this.#picked]) this.#thin(material);
    this.draw();
  }

  #thin(material: MeshLambertMaterial) {
    material.userData.solid ??= {
      opacity: material.opacity,
      transparent: material.transparent,
      depth: material.depthWrite,
    };
    const { opacity, transparent, depth } = material.userData.solid;
    material.opacity = this.#through ? 0.15 : opacity;
    material.transparent = this.#through || transparent;
    material.depthWrite = !this.#through && depth;
    material.needsUpdate = true;
  }

  /** Tints the pieces that touch another, and gives the rest their own colour. */
  touching(ids: ReadonlySet<string>) {
    this.#touched = ids;
    this.#paint();
  }

  /** Rings these pieces' edges, and leaves their own colour. */
  outline(ids: ReadonlySet<string>) {
    for (const [id, group] of this.#pieces) {
      for (const child of group.children) {
        if (child instanceof LineSegments) child.material = ids.has(id) ? this.#ring : this.#edge;
      }
    }
    this.draw();
  }

  /** Puts a halo round each light that is on, stronger the brighter it is. */
  glow(lights: ReadonlyMap<string, Glow>) {
    for (const [id, halo] of this.#halos) {
      if (lights.has(id)) continue;
      this.#scene.remove(halo);
      halo.material.dispose();
      this.#halos.delete(id);
    }
    for (const [id, { colour, strength }] of lights) {
      const group = this.#pieces.get(id);
      if (!group) continue;
      let halo = this.#halos.get(id);
      if (!halo) {
        this.#halo ??= spot();
        const material = new SpriteMaterial({
          map: this.#halo,
          transparent: true,
          depthTest: false,
          blending: AdditiveBlending,
        });
        halo = new Sprite(material);
        const size = new Box3().setFromObject(group).getSize(new Vector3()).length();
        halo.scale.setScalar(Math.max(size * 3, 40));
        this.#halos.set(id, halo);
        this.#scene.add(halo);
      }
      halo.material.color.set(colour);
      // An eye sees a light at a quarter of its time on as far more than a quarter as bright.
      halo.material.opacity = 0.2 + 0.8 * Math.sqrt(strength);
    }
    // For tests: which pieces glow, and how strongly.
    this.#renderer.domElement.dataset.glow = [...lights]
      .map(([id, { strength }]) => `${id}:${strength.toFixed(2)}`)
      .join(" ");
    this.draw();
  }

  /** Draws on the ground what the lights throw there. The ground is then as far down as the light is high. */
  throws(shapes: ReadonlyMap<string, Throw>) {
    // Which pieces are there too: a light's piece may only arrive after its run.
    const key = JSON.stringify(
      [...shapes].map(([id, t]) => [id, t.x, t.y, t.height, t.width, t.points, this.#pieces.has(id)]),
    );
    const moved = key !== this.#threwAt;
    this.#threwAt = key;
    if (moved) {
      for (const sheet of this.#thrown.values()) {
        sheet.removeFromParent();
        for (const mesh of [sheet, ...(sheet.children as Mesh<BufferGeometry, MeshBasicMaterial>[])]) {
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
      }
      this.#thrown.clear();
      for (const [id, t] of shapes) {
        if (!this.#pieces.has(id)) continue;
        this.#chevrons ??= chevrons();
        const mesh = cast(t, this.#chevrons);
        // x and y lie on the ground, whichever way the project calls up.
        mesh.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), this.#camera.up);
        this.#thrown.set(id, mesh);
        this.#scene.add(mesh);
      }
    }
    for (const [id, mesh] of this.#thrown) {
      const t = shapes.get(id);
      mesh.visible = t?.on ?? false;
      const at = this.#pieces.get(id)?.position;
      if (!t || !at) continue;
      for (const child of [mesh, ...(mesh.children as Mesh<BufferGeometry, MeshBasicMaterial>[])])
        child.material.color.set(t.colour);
      // Follows the light without reframing, so that the view stays as the person left it.
      mesh.position.set(t.x, t.y, 0).applyQuaternion(mesh.quaternion).add(at);
      mesh.position.addScaledVector(this.#camera.up, -t.height);
    }
    // For tests: which shapes are on the ground now.
    this.#renderer.domElement.dataset.throws = [...this.#thrown]
      .flatMap(([id, m]) => (m.visible ? [id] : []))
      .join(" ");
    // A step back, so that where they land is in sight.
    if (moved && this.#thrown.size > 0) this.fit();
    else this.draw();
  }

  /** Draws on the glass of each small screen what it shows. */
  screens(shown: ReadonlyMap<string, { picture: ImageData; lit: Lit }>) {
    for (const [id, face] of this.#faces) {
      const lit = shown.get(id)?.lit;
      if (lit && face.parent === this.#pieces.get(id) && face.userData.lit === JSON.stringify(lit)) continue;
      face.removeFromParent();
      face.geometry.dispose();
      face.material.map?.dispose();
      face.material.dispose();
      this.#faces.delete(id);
    }
    for (const [id, { picture, lit }] of shown) {
      const group = this.#pieces.get(id);
      if (!group) continue;
      let face = this.#faces.get(id);
      if (!face) {
        const map = new CanvasTexture(document.createElement("canvas"));
        map.image.width = picture.width;
        map.image.height = picture.height;
        map.magFilter = NearestFilter;
        map.colorSpace = SRGBColorSpace;
        // Just above the foremost surface of the screen's shape.
        const front = Math.max(
          ...group.children.map((child) => {
            const { geometry } = child as Mesh;
            geometry.computeBoundingBox();
            return geometry.boundingBox!.max.z;
          }),
        );
        face = new Mesh(new PlaneGeometry(lit.width, lit.height), new MeshBasicMaterial({ map }));
        face.position.set(lit.x, lit.y, front + 0.05);
        face.userData.screen = true;
        face.userData.lit = JSON.stringify(lit);
        this.#faces.set(id, face);
        group.add(face);
      }
      const map = face.material.map!;
      (map.image as HTMLCanvasElement).getContext("2d")?.putImageData(picture, 0, 0);
      map.needsUpdate = true;
    }
    // For tests: which pieces show a picture.
    this.#renderer.domElement.dataset.screens = [...this.#faces.keys()].join(" ");
    this.draw();
  }

  /** Keeps each halo on the middle of its piece, wherever that is now. */
  #shine() {
    for (const [id, halo] of this.#halos) {
      const group = this.#pieces.get(id);
      halo.visible = Boolean(group?.visible);
      if (group) new Box3().setFromObject(group).getCenter(halo.position);
    }
  }

  /** Lights the pieces that were picked, over any other tint. `alone` fades the others, so that these are found. */
  light(ids: ReadonlySet<string>, alone = false) {
    this.#lit = ids;
    this.#alone = alone && [...ids].some((id) => this.#pieces.has(id));
    this.#paint();
  }

  #paint() {
    for (const [id, group] of this.#pieces) {
      const material = this.#lit.has(id)
        ? this.#picked
        : this.#touched.has(id)
          ? this.#clash
          : this.#alone
            ? this.#faint
            : group.userData.material;
      for (const child of group.children) {
        if (child instanceof Mesh && !child.userData.screen) child.material = material;
      }
      this.#cut.colour(id, first(material));
    }
    // For tests: which pieces are tinted, and which are lit.
    const drawn = (ids: ReadonlySet<string>) => [...ids].filter((id) => this.#pieces.has(id)).join(" ");
    this.#renderer.domElement.dataset.tinted = drawn(this.#touched);
    this.#renderer.domElement.dataset.lit = drawn(this.#lit);
    this.draw();
  }

  /** A faint grid under everything, so that the product stands on something. */
  #lay(box: Box3) {
    this.#removeFloor();
    this.#under = box.clone();
    const span = this.#span(box);
    // Squares grow with the floor, or from far away the lines are too thin and close to be seen.
    const square = 10 * 2 ** Math.max(0, Math.ceil(Math.log2(span / 2000)));
    const floor = new LineSegments(
      grid(span, Math.round(span / square)),
      new LineBasicMaterial({ color: this.#measure.color }),
    );
    floor.userData.span = span;
    floor.material.transparent = true;
    floor.material.opacity = 0.2;
    const up = this.#camera.up;
    let lowest = Number.POSITIVE_INFINITY;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) lowest = Math.min(lowest, x * up.x + y * up.y + z * up.z);
    // Under the walls if there are any, which stand around where the product started.
    const centre = this.#walls ? new Vector3() : box.getCenter(new Vector3());
    floor.position.copy(centre).addScaledVector(up, lowest - centre.dot(up));
    floor.quaternion.copy(this.#upright);
    this.#floor = floor;
    this.#scene.add(floor);
  }

  /** How wide the floor is: past the product, the walls and what a step back brings into sight. Doubles, so that it is seldom laid again. */
  #span(box: Box3) {
    const base = Math.ceil(box.getSize(new Vector3()).length() / 50) * 100 || 100;
    const need = Math.max(base, this.#far * 6, Number(this.#walls?.userData.half ?? 0) * 2);
    return base * 2 ** Math.ceil(Math.log2(need / base));
  }

  /** The walls of the floor that a product with wheels drives on, around where it started. */
  arena(half_mm: number | undefined) {
    if (half_mm === this.#walls?.userData.half) return;
    this.#walls?.removeFromParent();
    this.#walls?.geometry.dispose();
    this.#walls = undefined;
    if (half_mm !== undefined && this.#floor) {
      const high = 60;
      const box = new BoxGeometry(half_mm * 2, high, half_mm * 2).translate(0, high / 2, 0);
      this.#walls = new LineSegments(new EdgesGeometry(box), this.#measure);
      box.dispose();
      this.#walls.userData.half = half_mm;
      // At the height of the floor, but centred on the start, not under the product.
      const up = this.#camera.up;
      this.#walls.position.copy(up).multiplyScalar(this.#floor.position.dot(up));
      this.#walls.quaternion.copy(this.#upright);
      this.#scene.add(this.#walls);
    }
    if (this.#under && this.#floor) this.#lay(this.#under);
    this.draw();
  }

  #removeFloor() {
    if (!this.#floor) return;
    this.#scene.remove(this.#floor);
    this.#floor.geometry.dispose();
    this.#floor.material.dispose();
    this.#floor = undefined;
  }

  #removeDimensions() {
    for (const { line, label } of this.#dimensions.splice(0)) {
      this.#scene.remove(line);
      line.geometry.dispose();
      label.remove();
    }
  }

  /** The overall size of what is drawn, as three measured lines and in words. */
  #measureUp() {
    this.#removeDimensions();
    const box = extent(this.#pieces.values(), this.#upright);
    if (box.isEmpty()) {
      this.#sized("");
      return;
    }
    const { min, max } = box;
    const size = box.getSize(new Vector3());
    const off = Math.max(size.length() * 0.08, 4);
    const tick = off * 0.25;
    const across = new Vector3(0, 0, tick);
    const along = new Vector3(tick, 0, 0);
    // Width, depth and height, laid out with y up and then turned with the product.
    const lines: [Vector3, Vector3, Vector3, number][] = [
      [new Vector3(min.x, min.y, max.z + off), new Vector3(max.x, min.y, max.z + off), across, size.x],
      [new Vector3(max.x + off, min.y, min.z), new Vector3(max.x + off, min.y, max.z), along, size.z],
      [new Vector3(min.x - off, min.y, max.z), new Vector3(min.x - off, max.y, max.z), along, size.y],
    ];
    const mm = (length: number) => `${Number(length.toFixed(1))} mm`;
    for (const [a, b, end, length] of lines) {
      const points = [a, b, a.clone().sub(end), a.clone().add(end), b.clone().sub(end), b.clone().add(end)].map((p) =>
        p.clone().applyQuaternion(this.#upright),
      );
      const line = new LineSegments(new BufferGeometry().setFromPoints(points), this.#measure);
      const label = document.createElement("span");
      label.textContent = mm(length);
      this.#labels.append(label);
      this.#scene.add(line);
      const at = a.clone().add(b).multiplyScalar(0.5).applyQuaternion(this.#upright);
      this.#dimensions.push({ line, label, at });
    }
    this.#sized(`${mm(size.x)} wide, ${mm(size.z)} deep and ${mm(size.y)} high`);
  }

  /** Draws what the pen's tip leaves on the paper, while it is down on it. */
  #mark(pen: Group, paper: Group) {
    const own = bounds(pen);
    const tip = own.getCenter(new Vector3()).setZ(own.min.z).applyQuaternion(pen.quaternion).add(pen.position);
    // The paper lies flat, so its top is its own top moved to where it is.
    const top = bounds(paper).max.z + paper.position.z;
    let trail = this.#trails.get("pen");
    if (!trail) {
      trail = { points: [], line: new LineSegments(new BufferGeometry(), this.#inked) };
      this.#trails.set("pen", trail);
      this.#scene.add(trail.line);
    }
    if (tip.z > top + 0.6) {
      trail.down = undefined;
      return;
    }
    tip.z = top + 0.15;
    if (trail.down && trail.down.distanceTo(tip) < STEP_MM) return;
    // The first touch is a dot, so that the next move has somewhere to come from.
    trail.points.push(trail.down ?? tip, tip);
    trail.down = tip;
    if (trail.points.length > INK) trail.points.splice(0, 2);
    trail.line.geometry.dispose();
    trail.line.geometry = new BufferGeometry().setFromPoints(trail.points);
  }

  /** Adds where a piece now is to its path, which shows once it has moved. */
  #follow(id: string, group: Group) {
    // A product with a pen and paper shows what it draws, and no other paths across it.
    const paper = this.#pieces.get("paper");
    if (paper && this.#pieces.has("pen")) {
      if (id === "pen") this.#mark(group, paper);
      return;
    }
    const middle = bounds(group).getCenter(new Vector3()).applyQuaternion(group.quaternion).add(group.position);
    let trail = this.#trails.get(id);
    if (!trail) {
      trail = { points: [], line: new Line(new BufferGeometry(), this.#path) };
      this.#trails.set(id, trail);
      this.#scene.add(trail.line);
    }
    const last = trail.points.at(-1);
    if (last && last.distanceTo(middle) < STEP_MM) return;
    // Steps back as far as a path goes, so that none leaves the picture.
    const from = middle.distanceTo(this.#centre);
    if (this.#fitted && from > this.#reach) {
      this.#far *= from / this.#reach;
      this.#reach = from;
    }
    // Every piece of a driving product draws a line of its own, which reads as rods through it. The view
    // still steps back for them.
    trail.line.visible = !this.#walls;
    trail.points.push(middle);
    if (trail.points.length > TRAIL) trail.points.shift();
    trail.line.geometry.dispose();
    trail.line.geometry = new BufferGeometry().setFromPoints(trail.points);
  }

  #removeTrails() {
    for (const { line } of this.#trails.values()) {
      this.#scene.remove(line);
      line.geometry.dispose();
    }
    this.#trails.clear();
  }

  /** Says how the product is designed, which a cut is measured along. `place` has to follow. */
  stand(designed: Places) {
    for (const [id, group] of this.#pieces) {
      const at = designed[id];
      group.visible = at !== undefined;
      if (!at) continue;
      group.position.set(...at.at_mm);
      group.quaternion.set(...at.turn);
    }
    this.#home = extent(this.#pieces.values(), this.#upright);
    this.#aim();
  }

  /** Puts each piece where it is. A piece with no place is not drawn. */
  place(places: Places, moving: boolean, atStart = false, driven?: Frame["driven"]) {
    this.#driven = driven;
    cancelAnimationFrame(this.#arriving);
    if (atStart) this.#removeTrails();
    this.#places = places;
    const away = this.#apart > 0 ? this.#away() : undefined;
    for (const [id, group] of this.#pieces) {
      const at = places[id];
      group.visible = at !== undefined;
      if (!at) continue;
      group.position.set(...at.at_mm);
      group.quaternion.set(...at.turn);
      const by = away?.get(id);
      if (by) group.position.add(by);
      else this.#follow(id, group);
    }
    this.#cut.follow(this.#pieces);
    this.#wireUp(moving);
    this.#moving = moving;
    // Measured only while still: a size that flickers cannot be read. Moved apart, the product has none.
    if (moving || away) {
      this.#removeDimensions();
      this.#sized("");
    } else this.#measureUp();
    // Moving the pieces apart needs more room. Putting them together gives back the view there was.
    if (away) this.#before ??= { centre: this.#centre.clone(), far: this.#far, reach: this.#reach };
    if (!this.#fitted && this.#pieces.size > 0) this.fit();
    else this.draw();
    if (!away && this.#before) {
      this.#centre.copy(this.#before.centre);
      this.#far = this.#before.far;
      this.#reach = this.#before.reach;
      this.#before = undefined;
      this.draw();
    }
  }

  /**
   * How far each piece goes when they are moved apart: away from the middle of
   * them all. Those that share that middle would stay in each other, so all but
   * the largest go up instead, one above the other.
   */
  #away(): Map<string, Vector3> {
    const boxes = new Map<string, Box3>();
    const whole = new Box3();
    for (const [id, group] of this.#pieces) {
      const at = this.#places[id];
      if (!at) continue;
      group.position.set(...at.at_mm);
      group.quaternion.set(...at.turn);
      const box = new Box3().setFromObject(group);
      boxes.set(id, box);
      whole.union(box);
    }
    const middle = whole.getCenter(new Vector3());
    const size = whole.getSize(new Vector3()).length();
    const away = new Map<string, Vector3>();
    const inside: [string, number][] = [];
    for (const [id, box] of boxes) {
      const by = box.getCenter(new Vector3()).sub(middle);
      if (by.length() < size * 0.02) inside.push([id, box.getSize(new Vector3()).length()]);
      away.set(id, by.multiplyScalar(1.5 * this.#apart));
    }
    inside.sort((a, b) => b[1] - a[1]);
    for (const [at, [id]] of inside.entries()) {
      away.set(id, this.#camera.up.clone().multiplyScalar(at * size * this.#apart));
    }
    return away;
  }

  /** Moves the pieces apart, from 0 for as designed to 1, gliding there. Only the picture changes. */
  explode(share: number) {
    if (share === this.#wanted) return;
    this.#wanted = share;
    // For tests: how far they are moved.
    this.#renderer.domElement.dataset.apart = String(share);
    cancelAnimationFrame(this.#parting);
    const from = this.#apart;
    let start: number | undefined;
    const move = (to: number) => {
      this.#apart = to;
      this.#fitted = false;
      this.place(this.#places, this.#moving, true);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return move(share);
    const step = (time: number) => {
      start ??= time;
      const t = Math.min(1, (time - start) / PARTING);
      // Slow at both ends.
      const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      move(t < 1 ? from + (share - from) * eased : share);
      if (t < 1) this.#parting = requestAnimationFrame(step);
    };
    this.#parting = requestAnimationFrame(step);
  }

  /**
   * Shows pieces going to their places, over and over, each along a way that goes through nothing
   * already there. The pieces must have been placed. Only the picture changes.
   */
  arrive(ids: ReadonlySet<string>, solids?: (id: string) => Solid[] | undefined) {
    cancelAnimationFrame(this.#arriving);
    const moving = [...ids].flatMap((id) => {
      const group = this.#pieces.get(id);
      const at = this.#places[id];
      return group && at ? [{ group, at }] : [];
    });
    const { dataset } = this.#renderer.domElement;
    // For tests: how many pieces are shown going in.
    dataset.arriving = String(moving.length);
    if (moving.length === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const whole = new Box3();
    const rest = new Box3();
    for (const [id, group] of this.#pieces) {
      if (!group.visible) continue;
      whole.expandByObject(group);
      if (!ids.has(id)) rest.expandByObject(group);
    }
    const far = whole.getSize(new Vector3()).length() * 0.45;
    const up = this.#camera.up.clone().normalize();
    const low = rest.isEmpty() ? -Infinity : rest.getCenter(new Vector3()).dot(up);
    const reach = (id: string) => {
      const [shape, at] = [solids?.(id), this.#places[id]];
      return shape && at ? reachOf(shape, at.at_mm, at.turn) : [];
    };
    const there = [...this.#pieces.keys()].filter((id) => this.#pieces.get(id)?.visible && !ids.has(id)).flatMap(reach);
    const ways = waysIn([up.x, up.y, up.z].map(Math.round) as [number, number, number]);
    // Pieces that are one print in several colours go in as one, when there is a way for all of them.
    const all = [...ids].flatMap(reach);
    const shared = all.length > 0 ? wayIn(all, there, ways) : undefined;
    const from = [...ids].flatMap((id) => {
      const group = this.#pieces.get(id);
      if (!group || !this.#places[id]) return [];
      const piece = reach(id);
      const way =
        piece.length > 0 ? (shared ?? wayIn(piece, there, ways) ?? leastBlocked(piece, there, ways)) : undefined;
      // No further off than was looked at: beyond that something may be in the way.
      if (way) return [new Vector3(...way).multiplyScalar(travel(shared ? all : piece, way))];
      // Nothing is known of its shape: from above, or from below for what goes under all the rest.
      const centre = new Box3().setFromObject(group).getCenter(new Vector3());
      return [up.clone().multiplyScalar(centre.dot(up) < low ? -far : far)];
    });
    // Room for where they come from.
    this.zoom(1.25);
    let start: number | undefined;
    const step = (time: number) => {
      start ??= time;
      const t = Math.min(1, ((time - start) % (ARRIVING + ARRIVED)) / ARRIVING);
      const left = (1 - t) ** 3;
      for (const [at, { group, at: place }] of moving.entries()) {
        group.position.set(...place.at_mm).addScaledVector(from[at] as Vector3, left);
      }
      this.draw();
      this.#arriving = requestAnimationFrame(step);
    };
    this.#arriving = requestAnimationFrame(step);
  }

  /** Cuts the picture open, or closes it again. Gives how far along the cut is, in mm. */
  section(section: Section | undefined): CutAt | undefined {
    const before = this.#section !== undefined;
    this.#section = section;
    if (before !== (section !== undefined)) this.#cutAgain();
    this.#aim();
    this.draw();
    if (!section || this.#home.isEmpty()) return undefined;
    const of_mm = this.#home.getSize(new Vector3())[AXES[section.across]];
    return { across: section.across, at_mm: section.share * of_mm, of_mm };
  }

  /** Puts the plane of the cut where it belongs. */
  #aim() {
    if (!this.#section || this.#home.isEmpty()) return;
    const { across, share, other } = this.#section;
    const axis = AXES[across];
    const point = this.#home.getCenter(new Vector3());
    // Exactly at an end, the cut would lie in the face of a part and flicker.
    const [low, high] = [this.#home.min[axis], this.#home.max[axis]];
    point[axis] = low + (high - low) * Math.min(0.9999, Math.max(0.0001, share));
    const way = new Vector3();
    way[axis] = other ? 1 : -1;
    const size = this.#home.getSize(new Vector3()).length();
    this.#cut.aim(point.applyQuaternion(this.#upright), way.applyQuaternion(this.#upright), size);
  }

  /** Makes or takes away what fills the cut. */
  #cutAgain() {
    const on = this.#section !== undefined;
    this.#cut.show(on, this.#pieces);
    const planes = this.#cut.planes;
    const own = [...this.#tones.values(), ...this.#colours.values(), ...this.#cores.values()];
    for (const material of [this.#faint, this.#edge, this.#clash, this.#picked, ...own]) {
      material.clippingPlanes = planes;
    }
    this.#cut.follow(this.#pieces);
    this.#aim();
    this.#paint();
  }

  /** The colour that most of a piece is drawn in, for the list to say which is which. */
  swatch(id: string): string | undefined {
    const group = this.#pieces.get(id);
    const piece = this.#shown.find((p) => p.id === id);
    if (!group || !piece) return undefined;
    const counts = piece.mesh?.colours.map((c) => c.triangles) ?? [];
    const most = Math.max(0, counts.indexOf(Math.max(...counts)));
    const own: MeshLambertMaterial | MeshLambertMaterial[] = group.userData.material;
    const material = Array.isArray(own) ? own[most] : own;
    return material && `#${material.color.getHexString()}`;
  }

  /** Looks at everything that is drawn. */
  fit(ids?: ReadonlySet<string>) {
    const box = new Box3();
    for (const [id, group] of this.#pieces) if (group.visible && (ids?.has(id) ?? true)) box.expandByObject(group);
    if (!box.isEmpty()) {
      for (const { points } of this.#trails.values()) for (const point of points) box.expandByPoint(point);
      if (!ids) for (const mesh of this.#thrown.values()) box.expandByObject(mesh);
      const { center, radius } = box.getBoundingSphere(new Sphere());
      this.#centre.copy(center);
      this.#reach = Math.max(radius, 5);
      this.#far = this.#reach * 3.2;
      this.#fitted = true;
      this.#lay(box);
    }
    this.draw();
  }

  /** Where a point of the product is on the canvas, and how much a direction there points at the eye, from -1 to 1. */
  sight(point: readonly number[], way: readonly number[]) {
    const { clientWidth, clientHeight } = this.#renderer.domElement;
    const at = new Vector3(...(point as [number, number, number]));
    const towards = this.#camera.position
      .clone()
      .sub(at)
      .normalize()
      .dot(new Vector3(...(way as [number, number, number])).normalize());
    at.project(this.#camera);
    return { x: ((at.x + 1) / 2) * clientWidth, y: ((1 - at.y) / 2) * clientHeight, towards };
  }

  /**
   * Turns the eye to where these pieces are least hidden by the others, so that what goes in
   * through an opening is seen through it. The view stays as it is when no other is better.
   */
  lookIn(ids: ReadonlySet<string>) {
    const others: Object3D[] = [];
    const points: Vector3[] = [];
    for (const [id, group] of this.#pieces) {
      if (!group.visible) continue;
      group.updateMatrixWorld(true);
      if (!ids.has(id)) {
        others.push(...group.children.filter((child) => child instanceof Mesh));
        continue;
      }
      const box = new Box3().setFromObject(group);
      const middle = box.getCenter(new Vector3());
      const size = box.getSize(new Vector3()).multiplyScalar(0.4);
      points.push(middle);
      for (const axis of ["x", "y", "z"] as const) {
        for (const side of [-1, 1]) {
          const point = middle.clone();
          point[axis] += side * size[axis];
          points.push(point);
        }
      }
    }
    const ray = new Raycaster();
    const seen = (angle: number, height: number) => {
      const way = new Vector3(Math.sin(angle) * Math.cos(height), Math.sin(height), Math.cos(angle) * Math.cos(height));
      way.applyQuaternion(this.#upright);
      return points.filter((point) => {
        ray.set(point, way);
        return ray.intersectObjects(others, false).length === 0;
      }).length;
    };
    let best = { angle: this.#angle, height: this.#height, seen: seen(this.#angle, this.#height) };
    // Level enough to look in at a side, then from above.
    for (const height of [this.#height, 0.25, 0.9]) {
      for (let eighth = 0; eighth < 8; eighth++) {
        const angle = this.#angle + (eighth * Math.PI) / 4;
        const count = seen(angle, height);
        if (count > best.seen) best = { angle, height, seen: count };
      }
    }
    this.turn(best.angle - this.#angle, best.height - this.#height);
  }

  /** Turns the eye to one side of the product. */
  look(angle: number, height: number) {
    this.#angle = angle;
    this.#height = height;
    this.draw();
  }

  /** Slides the view by this many pixels, so that what is under the pointer stays under it. */
  pan(x: number, y: number) {
    const { clientHeight } = this.#renderer.domElement;
    const each = (2 * this.#far * Math.tan((this.#camera.fov * Math.PI) / 360)) / Math.max(1, clientHeight);
    const [right, up] = [new Vector3(), new Vector3()];
    this.#camera.matrixWorld.extractBasis(right, up, new Vector3());
    this.#centre.addScaledVector(right, -x * each).addScaledVector(up, y * each);
    this.draw();
  }

  turn(angle: number, height: number) {
    this.#angle += angle;
    this.#height = Math.max(-1.4, Math.min(1.4, this.#height + height));
    this.draw();
  }

  /** After the mouse lets go: a flat product that is seen from its edge is only a line, so it is tipped. */
  settle() {
    if (this.#home.isEmpty() || Math.abs(this.#height) >= LOWEST) return;
    const size = this.#home.getSize(new Vector3());
    if (size.y >= 0.4 * Math.max(size.x, size.z)) return;
    this.#height = this.#height < 0 ? -LOWEST : LOWEST;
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
    if (this.#waiting || this.eyes) return;
    this.#waiting = requestAnimationFrame((time) => {
      this.#waiting = 0;
      const flat = Math.cos(this.#height);
      this.#camera.position
        .set(Math.sin(this.#angle) * flat, Math.sin(this.#height), Math.cos(this.#angle) * flat)
        .applyQuaternion(this.#upright)
        .multiplyScalar(this.#far * narrow(this.#camera))
        .add(this.#centre);
      this.#camera.lookAt(this.#centre);
      if (this.#floor && this.#under && this.#floor.userData.span !== this.#span(this.#under)) this.#lay(this.#under);
      // Arrows and measures would cross. The sizes are also given in words.
      for (const { line, label } of this.#dimensions) {
        line.visible = !this.#arrows;
        label.toggleAttribute("hidden", !line.visible);
      }
      this.#shine();
      if (this.#staging.busy || this.#hidden.size || this.#stringing.busy || this.#unstrung.size) {
        this.#stage(time);
      }
      this.#renderer.render(this.#scene, this.#camera);
      if (this.#whole) window.dispatchEvent(new Event(DRAWN));
      const { clientWidth, clientHeight } = this.#renderer.domElement;
      for (const { label, at } of this.#dimensions) {
        const on = at.clone().project(this.#camera);
        // The words stay whole inside the view.
        const within = (at: number, size: number, room: number) => Math.min(room - size / 2, Math.max(size / 2, at));
        label.style.left = `${within(((on.x + 1) / 2) * clientWidth, label.offsetWidth, clientWidth)}px`;
        label.style.top = `${within(((1 - on.y) / 2) * clientHeight, label.offsetHeight, clientHeight)}px`;
      }
      this.#arrows?.drawn(
        {
          renderer: this.#renderer,
          scene: this.#scene,
          camera: this.#camera,
          pieces: this.#pieces,
          cut: this.#cut,
          clear: (group) =>
            group.children.some(
              (child) => child instanceof Mesh && (first(child.material) as MeshLambertMaterial).transparent,
            ),
        },
        () => this.draw(),
      );
      this.#awake.drawn(time, this.#moving);
      for (const drawn of this.#watching) drawn();
      // For tests and measuring: how many drawings there have been.
      const canvas = this.#renderer.domElement;
      canvas.dataset.path = String([...this.#trails.values()].reduce((n, t) => n + t.points.length, 0));
      canvas.dataset.drawn = String(Number(canvas.dataset.drawn ?? 0) + 1);
    });
  }

  /**
   * What the camera that is this piece sees, from the front of its lens along
   * its own +z, with the place the product is used in around it. The picture is
   * only there until the caller gives up the task, so it is copied at once.
   */
  see(id: string, name: SceneName): HTMLCanvasElement | undefined {
    const group = this.#pieces.get(id);
    if (!group?.visible || this.#home.isEmpty()) return undefined;
    const box = new Box3();
    for (const child of group.children) {
      if (!(child instanceof Mesh)) continue;
      child.geometry.computeBoundingBox();
      if (child.geometry.boundingBox) box.union(child.geometry.boundingBox);
    }
    if (box.isEmpty()) return undefined;

    if (this.#around?.name !== name) {
      this.#removeAround();
      this.#around = { name, ...surroundings(name) };
      this.#scene.add(this.#around.group);
    }
    const { group: around, sky } = this.#around;
    // Under the product as it was designed, so that it stays as the product moves.
    const feet = this.#home.getCenter(new Vector3()).setY(this.#home.min.y);
    around.position.copy(feet.applyQuaternion(this.#upright));
    around.quaternion.copy(this.#upright);

    // Seen as things are: nothing is seen through, and no line that is only drawn to be read.
    for (const piece of this.#pieces.values())
      for (const child of piece.children) {
        if (child instanceof LineSegments) child.visible = false;
        else if (child instanceof Mesh) {
          const material = first(child.material) as MeshLambertMaterial;
          if (!material.transparent) continue;
          Object.assign(material, { transparent: false, opacity: 1, depthWrite: true });
          material.needsUpdate = true;
        }
      }
    if (this.#floor) this.#floor.visible = false;
    for (const { line } of this.#dimensions) line.visible = false;
    for (const { line } of this.#trails.values()) line.visible = false;

    const middle = box.getCenter(new Vector3());
    group.updateWorldMatrix(true, false);
    const eye = group.localToWorld(new Vector3(middle.x, middle.y, box.max.z + 0.5));
    const ahead = new Vector3(0, 0, 1).applyQuaternion(group.quaternion);
    const lens = new PerspectiveCamera(48, 4 / 3, 1, 100_000);
    lens.position.copy(eye);
    // The picture stands the product's way up, unless the camera looks straight up or down.
    // ponytail: a camera mounted rolled is shown upright. Take its own +y here if parts come to say which way up they are.
    lens.up.set(0, 1, 0).applyQuaternion(this.#upright);
    if (Math.abs(ahead.dot(lens.up)) > 0.95) lens.up.set(0, 1, 0).applyQuaternion(group.quaternion);
    lens.lookAt(eye.add(ahead));

    this.#scene.background = sky;
    this.#shine();
    this.#renderer.render(this.#scene, lens);
    this.#scene.background = null;
    return this.#renderer.domElement;
  }

  #removeAround() {
    if (!this.#around) return;
    this.#scene.remove(this.#around.group);
    for (const mesh of this.#around.group.children as Mesh<BufferGeometry, MeshLambertMaterial>[]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.#around = undefined;
  }

  /** Puts handles on a piece, or takes them away. `done` is told where it was let go. */
  handle(id: string | undefined, mode: "translate" | "rotate", done: (id: string, pose: Places[string]) => void) {
    const group = id === undefined ? undefined : this.#pieces.get(id);
    this.#handled = done;
    if (!group) {
      this.#handles?.detach();
      this.draw();
      return;
    }
    if (!this.#handles) {
      const handles = new TransformControls(this.#camera, this.#renderer.domElement);
      // The steps that a hand can set without typing.
      handles.setTranslationSnap(1);
      handles.setRotationSnap(Math.PI / 12);
      handles.addEventListener("change", () => this.draw());
      handles.addEventListener("mouseUp", () => {
        const piece = handles.object;
        if (!piece) return;
        const at = piece.position.toArray();
        const turn = piece.quaternion.toArray() as [number, number, number, number];
        for (const [name, group] of this.#pieces) if (group === piece) this.#handled?.(name, { at_mm: at, turn });
      });
      this.#scene.add(handles.getHelper());
      this.#handles = handles;
    }
    this.#handles.setMode(mode);
    this.#handles.attach(group);
    this.draw();
  }

  /** Whether the pointer is on a handle, so that the press is not for the view. */
  holding() {
    return Boolean(this.#handles?.object && this.#handles.axis);
  }

  /** The piece at a place in the picture, in pixels from its top left corner. */
  at(x: number, y: number): string | undefined {
    const { clientWidth, clientHeight } = this.#renderer.domElement;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((2 * x) / clientWidth - 1, 1 - (2 * y) / clientHeight), this.#camera);
    let nearest = Number.POSITIVE_INFINITY;
    let found: string | undefined;
    for (const [id, group] of this.#pieces) {
      if (!group.visible) continue;
      const met = this.#cut.meets(ray, group);
      // Of two in the same place, the later one is drawn over the other.
      if (met && met.distance <= nearest) [nearest, found] = [met.distance, id];
    }
    return found;
  }

  /** Points at these, with labels in `host`, until the function it gives back is called. */
  point(host: HTMLElement, targets: readonly Target[], told: (missing: ReadonlyMap<string, Missing>) => void) {
    const arrows = new Arrows(host, targets, told);
    this.#arrows = arrows;
    this.draw();
    return () => {
      arrows.dispose();
      if (this.#arrows !== arrows) return;
      this.#arrows = undefined;
      this.draw();
    };
  }

  /** Calls `drawn` after each drawing, until the function it gives back is called. */
  onDrawn(drawn: () => void) {
    this.#watching.add(drawn);
    return () => void this.#watching.delete(drawn);
  }

  /**
   * Where parts are in the drawing, for marks over it. Of a part that is used
   * more than once, it takes the first piece that is placed, because nothing
   * says which one is meant.
   */
  surface(parts: readonly { id: string; label: string; pieces: readonly string[] }[]): PartsSurface {
    const canvas = this.#renderer.domElement;
    const placed = parts.flatMap(({ id, label, pieces }) => {
      const object = pieces.map((piece) => this.#pieces.get(piece)).find((group) => group?.visible);
      return object ? [{ id, label, object }] : [];
    });
    return sceneSurface(placed, this.#camera, canvas.clientWidth, canvas.clientHeight);
  }

  #clear() {
    this.#hidden.clear();
    this.#handles?.detach();
    this.glow(new Map());
    this.screens(new Map());
    for (const group of this.#pieces.values()) this.#scene.remove(group);
    this.#pieces.clear();
    this.#wired = "";
    for (const mesh of this.#wires.children as Mesh[]) mesh.geometry.dispose();
    this.#wires.clear();
    this.#strung = "";
    for (const mesh of this.#strings.children as Mesh[]) mesh.geometry.dispose();
    this.#strings.clear();
    this.#removeFloor();
    this.#removeTrails();
    this.#removeDimensions();
    this.#under = undefined;
    this.#before = undefined;
    this.#sized("");
  }

  dispose() {
    this.#removeAround();
    this.#staging.clear();
    this.#stringing.clear();
    this.#unstrung.clear();
    cancelAnimationFrame(this.#arriving);
    this.#arrows = undefined;
    this.#handles?.dispose();
    this.#unlisten();
    this.#theme.disconnect();
    cancelAnimationFrame(this.#waiting);
    cancelAnimationFrame(this.#parting);
    this.#clear();
    this.#cut.dispose();
    this.#forget(this.#drawn);
    this.#faint.dispose();
    for (const material of this.#tones.values()) material.dispose();
    this.#edge.dispose();
    for (const material of this.#cores.values()) material.dispose();
    this.#measure.dispose();
    this.#path.dispose();
    this.#inked.dispose();
    this.#clash.dispose();
    this.#picked.dispose();
    for (const material of this.#colours.values()) material.dispose();
    this.#renderer.dispose();
    // Not on the dev server: React mounts twice there, on the same canvas, and a lost context stays lost.
    if (!import.meta.env.DEV) this.#renderer.forceContextLoss();
    // WebKit frees a canvas long after it is gone. Until then an empty one holds no picture.
    const canvas = this.#renderer.domElement;
    canvas.width = 0;
    canvas.height = 0;
  }
}
