// The print bed: the parts to print as they would lie on it, to turn and look at.

import type { Project } from "@openform/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  GridHelper,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { colourOf } from "../twin/colours";
import type { Mesh as Shape } from "./files";
import { arrange, BED_MM, PLATE_STEP_MM } from "./plate";

export function PrintBed({
  project,
  pieces,
  meshes,
}: {
  project: Project;
  pieces: Project["instances"];
  meshes: Record<string, Shape | undefined>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const laid = useMemo(
    () =>
      arrange(
        pieces.flatMap((i) => {
          const shape = meshes[i.part_id];
          return shape ? [{ id: i.id, shape }] : [];
        }),
      ),
    [pieces, meshes],
  );

  useEffect(() => {
    if (!canvas.current) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas: canvas.current, antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(window.devicePixelRatio);
    const scene = new Scene();
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(1, -2, 3);
    scene.add(new AmbientLight(0xffffff, 1.2), light);
    // Plates stand side by side. z is up, as it is for a printer.
    const plates = Math.max(1, laid.plates);
    const made: (BufferGeometry | MeshStandardMaterial)[] = [];
    for (let n = 0; n < plates; n++) {
      const grid = new GridHelper(BED_MM, 16, 0x8a8a8a, 0x5a5a5a);
      grid.rotation.x = Math.PI / 2;
      grid.position.set(n * PLATE_STEP_MM + BED_MM / 2, BED_MM / 2, -0.05);
      scene.add(grid);
    }
    for (const placed of laid.placed) {
      const partId = pieces.find((i) => i.id === placed.id)?.part_id;
      const shape = partId ? meshes[partId] : undefined;
      const part = project.parts.find((p) => p.id === partId);
      if (!shape || !part) continue;
      const indexed = new BufferGeometry();
      indexed.setAttribute("position", new BufferAttribute(shape.positions, 3));
      indexed.setIndex(new BufferAttribute(shape.triangles, 1));
      const geometry = indexed.toNonIndexed();
      indexed.dispose();
      geometry.computeVertexNormals();
      const material = new MeshStandardMaterial({ color: colourOf(project, part) ?? 0xc9c9c9, roughness: 0.7 });
      made.push(geometry, material);
      const mesh = new Mesh(geometry, material);
      mesh.position.set(placed.at_mm[0] + placed.plate * PLATE_STEP_MM, placed.at_mm[1], placed.at_mm[2]);
      mesh.quaternion.set(...placed.turn);
      scene.add(mesh);
    }
    const middle = ((plates - 1) * PLATE_STEP_MM + BED_MM) / 2;
    const camera = new PerspectiveCamera(35, 1, 1, 20_000);
    camera.up.set(0, 0, 1);
    const far = Math.max(1, plates * 0.8);
    camera.position.set(middle, -440 * far, 420 * far);
    const controls = new OrbitControls(camera, renderer.domElement);
    // Below the middle, so that the bed stands above what lies over the bottom of the view.
    controls.target.set(middle, BED_MM / 4, 0);
    controls.update();
    // Drawn only when something changes, so that a still picture costs nothing.
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener("change", draw);
    const size = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      draw();
    });
    size.observe(canvas.current);
    return () => {
      size.disconnect();
      controls.dispose();
      for (const one of made) one.dispose();
      renderer.dispose();
    };
  }, [laid, pieces, meshes, project]);

  const names = (ids: string[]) => ids.map((id) => pieces.find((i) => i.id === id)?.name ?? id).join(", ");
  return (
    <div className="absolute inset-0 rounded-2xl bg-background">
      <canvas
        ref={canvas}
        role="img"
        aria-label={`The print bed with ${names(laid.placed.map((p) => p.id))}. Drag to turn it.`}
        className="size-full touch-none"
      />
      <p className="pointer-events-none absolute top-32 left-2 max-w-72 rounded-lg bg-card px-2 py-1 text-xs text-muted-foreground">
        {failed
          ? "This computer could not draw the print bed."
          : `${laid.placed.length} ${laid.placed.length === 1 ? "part" : "parts"} on ${laid.plates} ${laid.plates === 1 ? "plate" : "plates"} of ${BED_MM} × ${BED_MM} mm, each lying as low as it can without much support.`}
        {laid.too_big.length > 0 && ` Too large for this bed: ${names(laid.too_big)}.`}
      </p>
    </div>
  );
}
