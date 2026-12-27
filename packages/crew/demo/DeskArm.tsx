import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  AmbientLight,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { useReducedMotion } from "../src/motion";
import type { PartsSurface } from "../src/parts/surface";
import { type ScenePart, sceneSurface } from "../src/parts/three";
import { arm } from "./arm-geometry";

/** A sample desk arm. Its pose is told to it; nothing here simulates a servo. */
export function build() {
  const scene = new Scene();
  const mat = (color: string, roughness = 0.72) => new MeshStandardMaterial({ color, roughness, metalness: 0.02 });
  const m = {
    shell: mat("#8d9097"),
    dark: mat("#3f4148"),
    arm: mat("#d3d2cc", 0.6),
    button: mat("#c9c8c2", 0.45),
    servo: mat("#5a5d66"),
    horn: mat("#e8e7e2"),
  };
  const box = (
    parent: Group,
    w: number,
    h: number,
    d: number,
    r: number,
    material: MeshStandardMaterial,
    x: number,
    y: number,
    z = 0,
  ) => {
    const mesh = new Mesh(new RoundedBoxGeometry(w, h, d, 4, r), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const disc = (
    parent: Group,
    r: number,
    h: number,
    material: MeshStandardMaterial,
    x: number,
    y: number,
    z: number,
    lying = false,
  ) => {
    const mesh = new Mesh(new CylinderGeometry(r, r, h, 40), material);
    mesh.position.set(x, y, z);
    if (lying) mesh.rotation.x = Math.PI / 2;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
  };
  const group = (x = 0, y = 0, z = 0) => {
    const g = new Group();
    g.position.set(x, y, z);
    scene.add(g);
    return g;
  };

  const base = group();
  box(base, 236, 30, 116, 9, m.shell, 26, -6);
  box(base, 218, 3, 98, 1.4, m.dark, 26, 9.6);
  const button = group(-62, 11, 22);
  disc(button, 15, 4, m.servo, 0, 1, 0);
  disc(button, 11.5, 9, m.button, 0, 4, 0);
  const servo = group(0, arm.pivotY, 0);
  box(servo, 42, 38, 24, 3, m.servo, -4, -3, -22);
  const armPart = group(0, arm.pivotY, 0);
  box(armPart, arm.length + 14, arm.half * 2, 24, 6.5, m.arm, arm.length / 2 - 7, 0, 4);
  disc(armPart, 5.5, 4, m.dark, 0, 0, 17, true);
  const post = group(arm.postX, 0, 0);
  box(post, 11, 92, 84, 4, m.shell, 6, 53);
  const lid = group(arm.postX, arm.lidUnder + arm.lidThick / 2, 0);
  const plate = box(lid, 1, arm.lidThick, 84, 0, m.shell, 0, 0);
  const setLid = (length: number) => {
    plate.geometry.dispose();
    plate.geometry = new RoundedBoxGeometry(length + 12, arm.lidThick, 84, 4, 4);
    plate.position.x = (12 - length) / 2;
  };

  const ground = new Mesh(new PlaneGeometry(1400, 1400), new ShadowMaterial({ opacity: 0.26 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -21;
  ground.receiveShadow = true;
  scene.add(ground, new HemisphereLight("#ffffff", "#7a7c86", 1.5), new AmbientLight("#ffffff", 0.35));
  const sun = new DirectionalLight("#fff6ea", 2.4);
  sun.position.set(-150, 330, 240);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 260, bottom: -260, far: 900 });
  sun.shadow.radius = 5;
  scene.add(sun);

  const parts: ScenePart[] = [
    { id: "lid", label: "Lid", object: lid },
    { id: "arm", label: "Arm", object: armPart },
    { id: "servo", label: "Servo", object: servo },
    { id: "button", label: "Button", object: button },
    { id: "post", label: "Lid post", object: post },
    { id: "base", label: "Base", object: base },
  ];
  return { scene, parts, armPart, setLid };
}

export const partNames: Record<string, string> = {
  lid: "Lid",
  arm: "Arm",
  servo: "Servo",
  button: "Button",
  post: "Lid post",
  base: "Base",
};
const home = { yaw: -0.42, pitch: 0.3 };

export function DeskArm({
  angle,
  lid,
  children,
}: {
  angle: number;
  lid: number;
  children(surface: PartsSurface): ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const model = useMemo(build, []);
  const [view, setView] = useState(home);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [pose, setPose] = useState({ angle, lid });
  const shown = useRef(pose);
  useEffect(() => {
    shown.current = pose;
  });
  const [surface, setSurface] = useState<PartsSurface>();
  const gl = useRef<{ renderer: WebGLRenderer; camera: PerspectiveCamera } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    el.prepend(renderer.domElement);
    gl.current = { renderer, camera: new PerspectiveCamera(26, 1, 10, 4000) };
    const ro = new ResizeObserver(([e]) =>
      setSize({ w: Math.round(e!.contentRect.width), h: Math.round(e!.contentRect.height) }),
    );
    ro.observe(el);
    return () => {
      ro.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
      gl.current = null;
    };
  }, []);

  // Moves to a new pose over a moment, then stops asking for frames.
  useEffect(() => {
    if (still) return setPose({ angle, lid });
    if (shown.current.angle === angle && shown.current.lid === lid) return;
    let frame = 0;
    let begun = 0;
    let from: typeof pose | undefined;
    const tick = (now: number) => {
      begun ||= now;
      setPose((p) => {
        from ??= p;
        const span = 250 + Math.abs(angle - from.angle) * 17;
        const t = Math.min(1, (now - begun) / span);
        const k = t * t * (3 - 2 * t);
        return t >= 1
          ? { angle, lid }
          : { angle: from.angle + (angle - from.angle) * k, lid: from.lid + (lid - from.lid) * k };
      });
      if (now - begun < 2200) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [angle, lid, still]);

  // Draws once per change. There is no render loop.
  useEffect(() => {
    if (!gl.current || !size.w || !size.h) return;
    const { renderer, camera } = gl.current;
    model.armPart.rotation.z = (pose.angle * Math.PI) / 180;
    model.setLid(pose.lid);
    const centre = new Vector3(26, 46, 0);
    // Far enough back to leave room for the agents around the model.
    const back = Math.max(760, 1010 / Math.min(1.5, size.w / size.h));
    camera.aspect = size.w / size.h;
    camera.position.set(
      centre.x + Math.sin(view.yaw) * Math.cos(view.pitch) * back,
      centre.y + Math.sin(view.pitch) * back,
      Math.cos(view.yaw) * Math.cos(view.pitch) * back,
    );
    camera.lookAt(centre);
    camera.updateProjectionMatrix();
    renderer.setSize(size.w, size.h, false);
    renderer.render(model.scene, camera);
    setSurface(sceneSurface(model.parts, camera, size.w, size.h));
  }, [model, pose, size, view]);

  const turn = (yaw: number, pitch: number) =>
    setView((v) => ({
      yaw: Math.max(-1.4, Math.min(1.4, v.yaw + yaw)),
      pitch: Math.max(0.02, Math.min(1.2, v.pitch + pitch)),
    }));

  return (
    <div
      ref={host}
      className="stage"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys turn it, so it must take focus.
      tabIndex={0}
      role="application"
      aria-label="Sample desk arm in 3D. Arrow keys turn the view, Home resets it."
      onKeyDown={(e) => {
        const by = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[e.key];
        if (e.target !== e.currentTarget) return;
        if (by) turn(by[0]!, by[1]!);
        else if (e.key === "Home") setView(home);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (e.target instanceof HTMLCanvasElement) e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) turn(-e.movementX * 0.006, e.movementY * 0.005);
      }}
    >
      {surface && children(surface)}
    </div>
  );
}
