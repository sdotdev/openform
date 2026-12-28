// One still, lit picture of the product, made from the meshes of its parts where
// their records put them. It is drawn once, off screen, and nothing keeps running.
import type { Project } from "@openform/contracts";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  Sphere,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Mesh as Part } from "../../cad/files";
import { colourOf } from "../../twin/colours";

const WIDTH = 1600;
const HEIGHT = 1000;
/** A photographer's sweep: light and plain, so that a dark part and a pale one both stand out. */
const SWEEP = 0xe9e8e4;
/** For a part whose material is not known. */
const UNKNOWN = 0x8b9099;

/** Room around the product, as a share of the picture. */
const MARGIN = 1.08;

/**
 * How far from the middle of the box the camera must be, in direction `from`, for
 * every corner of it to be in the picture. A tall thin product and a flat wide
 * one then both fill it, and neither is cut off.
 */
export function distance(box: Box3, from: Vector3, camera: PerspectiveCamera): number {
  const right = new Vector3(0, 1, 0).cross(from).normalize();
  const up = from.clone().cross(right);
  const tan = Math.tan((camera.fov * Math.PI) / 360);
  const center = box.getCenter(new Vector3());
  let far = 0;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const corner = new Vector3(x, y, z).sub(center);
        const across = Math.abs(corner.dot(right)) / (tan * camera.aspect);
        const high = Math.abs(corner.dot(up)) / tan;
        far = Math.max(far, corner.dot(from) + Math.max(across, high) * MARGIN);
      }
  return far;
}

/** A data URL, or nothing where there is nothing to draw or no graphics to draw with. */
export function render(project: Project, meshes: Record<string, Part>): { url: string; pieces: number } | undefined {
  const product = new Group();
  const made: { dispose(): void }[] = [];
  const materials = new Map<number, MeshStandardMaterial>();
  const material = (colour: number) => {
    let found = materials.get(colour);
    if (!found) {
      found = new MeshStandardMaterial({ color: new Color(colour), roughness: 0.55, metalness: 0.05 });
      materials.set(colour, found);
      made.push(found);
    }
    return found;
  };
  for (const { part_id, place } of project.instances) {
    const mesh = meshes[part_id];
    const part = project.parts.find((p) => p.id === part_id);
    if (!mesh || !part || place.state !== "known") continue;
    let shape = new BufferGeometry();
    shape.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    shape.setIndex(new BufferAttribute(mesh.triangles, 1));
    if (mesh.normals) shape.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
    else {
      shape = shape.toNonIndexed();
      shape.computeVertexNormals();
    }
    made.push(shape);
    const own = colourOf(project, part) ?? UNKNOWN;
    let first = 0;
    const each = mesh.colours.map((c, at) => {
      shape.addGroup(first, 3 * c.triangles, at);
      first += 3 * c.triangles;
      return material(c.colour ? Number.parseInt(c.colour.slice(1), 16) : own);
    });
    const piece = new Mesh(shape, each.length ? each : material(own));
    piece.position.set(...place.at_mm);
    piece.quaternion.set(...place.turn);
    piece.castShadow = piece.receiveShadow = true;
    product.add(piece);
  }
  const pieces = product.children.length;
  if (!pieces) return undefined;

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch {
    for (const each of made) each.dispose();
    return undefined;
  }
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  // Whichever way is up for the product is up in the picture.
  const up = new Vector3(...(project.manifest.up ?? [0, 1, 0])).normalize();
  product.quaternion.setFromUnitVectors(up, new Vector3(0, 1, 0)).normalize();
  product.updateMatrixWorld(true);
  const box = new Box3().setFromObject(product);
  const { center, radius } = box.getBoundingSphere(new Sphere());

  const scene = new Scene();
  scene.background = new Color(SWEEP);
  const room = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.7;

  const sun = new DirectionalLight(0xffffff, 2);
  sun.position.copy(center).add(new Vector3(1, 2, 1.2).multiplyScalar(radius));
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 8;
  sun.shadow.normalBias = radius / 500;
  Object.assign(sun.shadow.camera, {
    left: -2 * radius,
    right: 2 * radius,
    top: 2 * radius,
    bottom: -2 * radius,
    near: radius / 10,
    far: 8 * radius,
  });
  sun.shadow.camera.updateProjectionMatrix();

  const floor = new Mesh(new PlaneGeometry(20 * radius, 20 * radius), new ShadowMaterial({ opacity: 0.18 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(center.x, box.min.y, center.z);
  floor.receiveShadow = true;
  made.push(floor.geometry, floor.material);
  scene.add(product, floor, sun, sun.target);

  // Three quarters from the front, a little above, far enough for all of it.
  const camera = new PerspectiveCamera(28, WIDTH / HEIGHT, radius / 10, 40 * radius);
  const from = new Vector3(0.65, 0.5, 1).normalize();
  camera.position
    .copy(from)
    .multiplyScalar(distance(box, from, camera))
    .add(center);
  camera.lookAt(center);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL("image/png");

  for (const each of made) each.dispose();
  room.dispose();
  pmrem.dispose();
  environment.dispose();
  sun.dispose();
  renderer.dispose();
  // A page may hold only a few of these at once, and this one is done.
  renderer.forceContextLoss();
  return { url, pieces };
}
