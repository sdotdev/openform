import {
  ACESFilmicToneMapping, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry,
  Group, HemisphereLight, LatheGeometry, Mesh, MeshStandardMaterial, Object3D, Path, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, Scene, Shape, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const paint = (color: number, metalness: number, roughness: number) =>
  new MeshStandardMaterial({ color, metalness, roughness });

const mat = {
  shell: paint(0xd9dbdf, 0.05, 0.55),
  dark: paint(0x2a2d32, 0.1, 0.6),
  steel: paint(0xa9adb4, 0.9, 0.32),
  brass: paint(0xc79a4b, 0.85, 0.35),
  servo: paint(0x25364f, 0.05, 0.5),
  board: paint(0x14513a, 0.1, 0.6),
  accent: paint(0xff8a4c, 0.05, 0.5),
};

function part(parent: Object3D, geometry: BufferGeometry, material: MeshStandardMaterial, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** A socket-head screw with a real helical thread. */
function screwGeometry() {
  const thread: Vector3[] = [];
  for (let i = 0; i <= 160; i++) {
    const a = (i / 160) * Math.PI * 2 * 8;
    thread.push(new Vector3(Math.cos(a) * 0.045, -0.02 - (i / 160) * 0.32, Math.sin(a) * 0.045));
  }
  const head = [0, 0.05, 0.05, 0.085, 0.09, 0.09, 0.085, 0].map((r, i) => new Vector2(r, [0.04, 0.04, 0.09, 0.09, 0.085, 0.005, 0, 0][i]));
  return { head: new LatheGeometry(head, 40), thread: new TubeGeometry(new CatmullRomCurve3(thread), 220, 0.012, 6) };
}

function gearGeometry(teeth: number, radius: number, thickness: number) {
  const s = new Shape();
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2;
    const r = i % 4 < 2 ? radius : radius * 0.86;
    if (i === 0) s.moveTo(r, 0);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  s.holes.push(new Path().absarc(0, 0, radius * 0.3, 0, Math.PI * 2, true));
  return new ExtrudeGeometry(s, { depth: thickness, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 48 });
}

/** A link with lightening holes, like a printed or machined arm. */
function linkGeometry(length: number, width: number) {
  const s = new Shape();
  s.absarc(0, 0, width, Math.PI, Math.PI * 2, false);
  s.absarc(0, length, width * 0.85, 0, Math.PI, false);
  s.closePath();
  for (const y of [0, length]) s.holes.push(new Path().absarc(0, y, width * 0.35, 0, Math.PI * 2, true));
  for (let i = 1; i < 5; i++) s.holes.push(new Path().absarc(0, (length * i) / 5, width * 0.42, 0, Math.PI * 2, true));
  return new ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 8, curveSegments: 64 });
}

export interface ArmView {
  joints: Float64Array;
  render(): void;
  /** Draws and waits until the graphics driver has really finished. */
  renderAndWait(): void;
  info: { triangles: number; meshes: number; drawCalls: number; width: number; height: number; pixelRatio: number };
  renderer: string;
}

export function createArm(canvas: HTMLCanvasElement): ArmView {
  const gl = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  gl.setPixelRatio(Math.min(devicePixelRatio, 2));
  gl.toneMapping = ACESFilmicToneMapping;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(0x111316);
  const camera = new PerspectiveCamera(38, 1, 0.1, 60);
  camera.position.set(6.2, 4.6, 8.2);
  camera.lookAt(0.4, 2.1, 0);
  scene.add(new HemisphereLight(0xdfe6f2, 0x1a1c20, 1.4));
  const sun = new DirectionalLight(0xffffff, 3.2);
  sun.position.set(4, 8, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 6, bottom: -3 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const floor = part(scene, new PlaneGeometry(40, 40), paint(0x1b1e22, 0, 0.95));
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;

  const screw = screwGeometry();
  const addScrew = (parent: Object3D, x: number, y: number, z: number, tiltX = 0) => {
    const g = new Group();
    g.position.set(x, y, z);
    g.rotation.x = tiltX;
    part(g, screw.head, mat.steel);
    part(g, screw.thread, mat.steel);
    parent.add(g);
  };

  // Base: case, lid, circuit board and its parts.
  const base = new Group();
  scene.add(base);
  part(base, new RoundedBoxGeometry(3, 0.7, 2.4, 10, 0.16), mat.shell, 0, 0.38, 0);
  part(base, new RoundedBoxGeometry(2.86, 0.14, 2.26, 10, 0.06), mat.dark, 0, 0.79, 0);
  part(base, new RoundedBoxGeometry(1.1, 0.05, 0.8, 4, 0.02), mat.board, -0.75, 0.89, 0.6);
  for (let i = 0; i < 24; i++) {
    part(base, new RoundedBoxGeometry(0.1, 0.05, 0.07, 3, 0.012), mat.dark, -1.2 + (i % 8) * 0.13, 0.93, 0.32 + Math.floor(i / 8) * 0.22);
  }
  for (let i = 0; i < 20; i++) part(base, new CylinderGeometry(0.014, 0.014, 0.16, 16), mat.brass, -1.24 + i * 0.05, 0.95, 0.96);
  for (const x of [-1.3, 1.3]) for (const z of [-1, 1]) addScrew(base, x, 0.86, z);

  const link = linkGeometry(2, 0.34);
  const forearm = linkGeometry(1.7, 0.28);
  const gear = gearGeometry(36, 0.3, 0.09);
  const pinion = gearGeometry(14, 0.13, 0.12);
  const bearing = new TorusGeometry(0.2, 0.045, 24, 96);
  const ball = new SphereGeometry(0.03, 20, 14);

  /** Servo, gears, bearing with balls, and screws around one joint. */
  const addJoint = (parent: Object3D) => {
    part(parent, new RoundedBoxGeometry(0.62, 0.34, 0.36, 8, 0.03), mat.servo, 0.12, 0, -0.42);
    part(parent, gear, mat.brass, 0, 0, 0.2);
    part(parent, pinion, mat.steel, 0.4, 0, 0.2);
    for (const z of [-0.16, 0.16]) part(parent, bearing, mat.steel, 0, 0, z);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      part(parent, ball, mat.steel, Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      addScrew(parent, Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0.33, Math.PI / 2);
    }
  };

  const turntable = new Group();
  turntable.position.set(0.5, 0.88, -0.2);
  base.add(turntable);
  part(turntable, new CylinderGeometry(0.62, 0.7, 0.22, 128, 4), mat.dark, 0, 0.1, 0);

  const shoulder = new Group();
  shoulder.position.y = 0.55;
  turntable.add(shoulder);
  addJoint(shoulder);
  for (const z of [-0.2, 0.08]) part(shoulder, link, mat.shell, 0, 0, z);

  const elbow = new Group();
  elbow.position.y = 2;
  shoulder.add(elbow);
  addJoint(elbow);
  for (const z of [-0.14, 0.02]) part(elbow, forearm, mat.shell, 0, 0, z);

  const head = new Group();
  head.position.y = 1.7;
  elbow.add(head);
  addJoint(head);
  part(head, new RoundedBoxGeometry(1.3, 0.16, 0.5, 10, 0.07), mat.dark, 0.4, 0.3, 0);
  part(head, new RoundedBoxGeometry(1.1, 0.03, 0.34, 6, 0.012), mat.accent, 0.4, 0.21, 0);

  // Wiring down each link.
  for (const [parent, length] of [[shoulder, 2], [elbow, 1.7]] as const) {
    for (let w = 0; w < 3; w++) {
      const curve = new CatmullRomCurve3(
        Array.from({ length: 7 }, (_, i) => new Vector3(0.1 * Math.sin(i * 1.4 + w), (length * i) / 6, 0.27 + w * 0.035)),
      );
      part(parent, new TubeGeometry(curve, 160, 0.016, 12), w === 0 ? mat.accent : mat.dark);
    }
  }

  const joints = Float64Array.of(90, 90, 90);
  const pose = () => {
    turntable.rotation.y = ((joints[0]! - 90) * Math.PI) / 180;
    shoulder.rotation.z = ((joints[1]! - 90) * Math.PI) / 260;
    elbow.rotation.z = -0.9 + ((joints[2]! - 90) * Math.PI) / 220;
    head.rotation.z = -shoulder.rotation.z - elbow.rotation.z;
  };

  const info = { triangles: 0, meshes: 0, drawCalls: 0, width: 0, height: 0, pixelRatio: gl.getPixelRatio() };
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const g = o.geometry as BufferGeometry;
    info.meshes++;
    info.triangles += (g.index ? g.index.count : g.attributes.position!.count) / 3;
  });

  const resize = () => {
    info.width = innerWidth;
    info.height = innerHeight;
    gl.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  const render = () => {
    pose();
    gl.render(scene, camera);
    info.drawCalls = gl.info.render.calls;
  };
  resize();
  addEventListener("resize", () => {
    resize();
    render();
  });

  const ctx = gl.getContext();
  const named = ctx.getExtension("WEBGL_debug_renderer_info");
  const pixel = new Uint8Array(4);
  return {
    joints,
    render,
    renderAndWait() {
      render();
      ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
    },
    info,
    renderer: String(ctx.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : ctx.RENDERER)),
  };
}
