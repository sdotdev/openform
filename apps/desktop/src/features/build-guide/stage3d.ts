// A small 3D stage that the user can spin: a scene, a camera that orbits what is in it, and a loop
// for what moves. The product's own 3D view draws designed solids; this draws things on the desk.
import {
  AmbientLight,
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  type Material,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/** A colour of colours.css, as three reads it. */
export const colour = (name: string) =>
  new Color(getComputedStyle(document.documentElement).getPropertyValue(`--real-${name}`).trim() || "gray");

/** Words drawn on a canvas, which a texture or a label shows. */
export function drawn(width: number, height: number, draw: (paint: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d");
  if (paint) draw(paint);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A name on a dark tag, always facing the eye and never hidden. */
export function tag(words: string, height = 1.3) {
  const wide = Math.max(2, words.length) * 40 + 40;
  const texture = drawn(wide, 90, (paint) => {
    paint.fillStyle = `#${colour("black").getHexString()}`;
    paint.beginPath();
    paint.roundRect(0, 0, wide, 90, 22);
    paint.fill();
    paint.fillStyle = `#${colour("white").getHexString()}`;
    paint.font = "700 58px Geist, sans-serif";
    paint.textAlign = "center";
    paint.textBaseline = "middle";
    paint.fillText(words, wide / 2, 48);
  });
  const sprite = new Sprite(new SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set((height * wide) / 90, height, 1);
  sprite.renderOrder = 10;
  return sprite;
}

export interface Stage {
  /** Back to where the view started. */
  reset: () => void;
  dispose: () => void;
}

/**
 * Shows `things` on the canvas, looked at from the front and above. `move` is called with the
 * time in seconds for as long as it is shown, and not at all for someone who wants no movement.
 * Throws where there is no 3D.
 */
export function stage(
  canvas: HTMLCanvasElement,
  things: Object3D,
  move?: (seconds: number) => void,
  // What the camera frames, where that is more than is shown now, so that it stays still from step to step.
  framed?: Box3,
): Stage {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const scene = new Scene();
  const sun = new DirectionalLight(colour("white"), 1.6);
  sun.position.set(6, 20, 12);
  scene.add(things, sun, new AmbientLight(colour("white"), 1.6));

  const camera = new PerspectiveCamera(35, 1, 0.5, 2000);
  const around = framed ?? new Box3().setFromObject(things);
  const center = around.getCenter(new Vector3());
  const size3 = around.getSize(new Vector3());
  const radius = size3.length() / 2;
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = radius * 0.6;
  controls.maxDistance = radius * 6;
  // Never from under the table.
  controls.maxPolarAngle = Math.PI * 0.47;
  // Nor from behind, where every printed name reads upside down.
  controls.minAzimuthAngle = -Math.PI * 0.4;
  controls.maxAzimuthAngle = Math.PI * 0.4;
  const home = () => {
    const half = (camera.fov * Math.PI) / 360;
    // Far enough for its width and for its depth, which a look from above and in front shortens.
    const far =
      Math.max(size3.x / 2 / (Math.tan(half) * camera.aspect), (size3.z * 0.45 + size3.y * 0.4) / Math.tan(half)) *
        1.08 +
      size3.z * 0.3;
    controls.target.copy(center);
    camera.position.copy(center).add(new Vector3(0, 0.82, 0.57).multiplyScalar(far));
    controls.update();
    draw();
  };
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const size = new ResizeObserver(([entry]) => {
    const { width = 0, height = 0 } = entry?.contentRect ?? {};
    if (width < 1 || height < 1) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    home();
  });
  size.observe(canvas);

  let frame = 0;
  if (move && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    let start: number | undefined;
    const step = (time: number) => {
      start ??= time;
      move((time - start) / 1000);
      draw();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  return {
    reset: home,
    dispose: () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      controls.dispose();
      things.traverse((thing) => {
        if (thing instanceof Mesh || thing instanceof Sprite) {
          if (thing instanceof Mesh) thing.geometry.dispose();
          for (const material of [thing.material].flat() as Material[]) {
            (material as { map?: CanvasTexture | null }).map?.dispose();
            material.dispose();
          }
        }
      });
      renderer.dispose();
    },
  };
}
