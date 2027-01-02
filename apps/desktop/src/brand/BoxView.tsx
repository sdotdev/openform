// The box in 3D, folding from the flat sheet that is printed and cut.
import { type Box, boxArtSvg, foldPieces, type Brand as Look } from "@openform/brand";
import { Button } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import {
  AmbientLight,
  BackSide,
  Box3,
  BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  Group,
  LineBasicMaterial,
  LineLoop,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/** Plain cardboard, the side nothing is printed on, and the line round each piece. */
const CARDBOARD = 0xb89b72;
const EDGE = 0x6f5c40;
/** Where the camera looks from: straight at the flat sheet, from a corner at the folded box. */
const FACING = new Vector3(0, 0, 1);
const CORNER = new Vector3(0.75, 0.55, 1).normalize();
const FOLD_MS = 1400;

/** Draws the box and gives back how to fold it: 0 is flat, 1 is closed. */
function scene(canvas: HTMLCanvasElement, box: Box, art: string) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const camera = new PerspectiveCamera(30, 1, 1, 100_000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  const world = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.4);
  sun.position.set(1, 2, 3);
  world.add(new AmbientLight(0xffffff, 2), sun);

  const { width, height } = box.sheet;
  const picture = document.createElement("canvas");
  const dots = 2048 / Math.max(width, height);
  picture.width = Math.round(width * dots);
  picture.height = Math.round(height * dots);
  const print = new CanvasTexture(picture);
  print.colorSpace = SRGBColorSpace;
  print.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const line = new LineBasicMaterial({ color: EDGE });

  const pieces = foldPieces(box);
  const root = new Group();
  world.add(root);
  const made: Group[] = [];
  const geometries: BufferGeometry[] = [];
  const materials = [line] as (LineBasicMaterial | MeshLambertMaterial)[];
  pieces.forEach((piece, i) => {
    // The sheet's y goes down and the scene's goes up.
    const at = piece.hinge?.at ?? { x: 0, y: 0 };
    const points = piece.outline.map((p) => new Vector2(p.x - at.x, at.y - p.y));
    const face = new ShapeGeometry(new Shape(points));
    const uv = face.getAttribute("uv");
    for (let v = 0; v < uv.count; v++) {
      uv.setXY(v, (uv.getX(v) + at.x) / width, 1 - (at.y - uv.getY(v)) / height);
    }
    const edge = new BufferGeometry().setFromPoints(points);
    const printed = new MeshLambertMaterial({ map: print });
    const plain = new MeshLambertMaterial({ color: CARDBOARD, side: BackSide });
    geometries.push(face, edge);
    materials.push(printed, plain);
    const group = new Group();
    const card = new Group();
    card.add(new Mesh(face, printed), new Mesh(face, plain), new LineLoop(edge, line));
    // The glue strip, dust flaps and tongues end up inside, just behind the card over them.
    if (i === 1 || piece.when[0] === 0.5 || piece.when[0] === 0.65) card.position.z = -Math.max(width, height) / 500;
    group.add(card);
    const parent = piece.parent === undefined ? undefined : pieces[piece.parent];
    const from = parent?.hinge?.at ?? { x: 0, y: 0 };
    group.position.set(at.x - from.x, from.y - at.y, 0);
    made.push(group);
    (piece.parent === undefined ? root : (made[piece.parent] as Group)).add(group);
  });

  const draw = () => renderer.render(world, camera);
  controls.addEventListener("change", draw);
  let folded = 0;
  const fold = (t: number) => {
    folded = t;
    pieces.forEach((piece, i) => {
      if (!piece.hinge) return;
      const [start, end] = piece.when;
      const part = Math.min(1, Math.max(0, (t - start) / (end - start)));
      (made[i] as Group).rotation[piece.hinge.along === "y" ? "y" : "x"] = (piece.turn * part * Math.PI) / 2;
    });
    // What is there is kept in the middle and filling the view.
    root.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(root);
    root.position.copy(bounds.getCenter(new Vector3())).negate();
    const size = bounds.getSize(new Vector3());
    const span = Math.max(size.y, size.x / camera.aspect, t * size.length());
    const far = (span / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.15 + size.z / 2;
    camera.position.copy(FACING.clone().lerp(CORNER, t).normalize().multiplyScalar(far));
    controls.target.set(0, 0, 0);
    controls.update();
    draw();
  };
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fold(folded);
  });
  resize.observe(canvas);

  const image = new Image();
  image.onload = () => {
    picture.getContext("2d")?.drawImage(image, 0, 0, picture.width, picture.height);
    print.needsUpdate = true;
    draw();
  };
  image.src = `data:image/svg+xml,${encodeURIComponent(art)}`;

  return {
    fold,
    dispose: () => {
      image.onload = null;
      resize.disconnect();
      controls.dispose();
      for (const each of [...geometries, ...materials, print]) each.dispose();
      renderer.dispose();
    },
  };
}

export default function BoxView({ box, look, facts }: { box: Box; look: Look; facts: string[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<ReturnType<typeof scene>>(undefined);
  const [fold, setFold] = useState(1);
  const [failed, setFailed] = useState(false);
  const moving = useRef(0);
  const shown = useRef(fold);
  shown.current = fold;
  const art = boxArtSvg(box, look, facts);
  // The box is made anew at every render, so it is the drawing of it that tells a change.
  const made = useRef(box);
  made.current = box;
  const size = `${box.sheet.width} ${box.sheet.height} ${box.card}`;

  useEffect(() => {
    if (!canvas.current) return;
    try {
      view.current = scene(canvas.current, made.current, art);
    } catch {
      return setFailed(true);
    }
    view.current.fold(shown.current);
    return () => {
      cancelAnimationFrame(moving.current);
      view.current?.dispose();
      view.current = undefined;
    };
  }, [art, size]);

  const turn = (to: number) => {
    setFold(to);
    view.current?.fold(to);
  };
  const play = (to: number) => {
    cancelAnimationFrame(moving.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return turn(to);
    const from = shown.current;
    const began = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - began) / (FOLD_MS * Math.abs(to - from) || 1)));
      turn(from + (to - from) * part);
      if (part < 1) moving.current = requestAnimationFrame(step);
    };
    moving.current = requestAnimationFrame(step);
  };

  if (failed) return <p className="text-muted-foreground">3D could not start on this computer.</p>;
  return (
    <div className="flex flex-col gap-2">
      <canvas
        ref={canvas}
        role="img"
        aria-label="The box in 3D, drag to turn it"
        className="h-80 w-full touch-none rounded-lg border bg-background"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" aria-pressed={fold === 0} onClick={() => play(0)}>
          Flat
        </Button>
        <Button size="sm" variant="secondary" aria-pressed={fold === 1} onClick={() => play(1)}>
          Folded
        </Button>
        <input
          type="range"
          aria-label="Fold"
          min={0}
          max={1}
          step={0.01}
          value={fold}
          onChange={(e) => {
            cancelAnimationFrame(moving.current);
            turn(Number(e.target.value));
          }}
          className="min-w-0 flex-1 accent-primary"
        />
      </div>
    </div>
  );
}
