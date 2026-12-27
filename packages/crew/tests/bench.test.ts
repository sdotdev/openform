import { Mesh, PerspectiveCamera, SphereGeometry } from "three";
import { it } from "vitest";
import { build } from "../demo/DeskArm";
import { sampleEvents, sampleRun } from "../demo/sample-events";
import { type Agent, replay } from "../src/crew";
import { layoutCrew } from "../src/map-layout";
import { circleOutline, placeAround } from "../src/parts/geometry";
import { sceneSurface } from "../src/parts/three";

/** `pnpm bench` prints how long the work behind one change takes. No graphics are involved. */
const time = (name: string, runs: number, fn: () => unknown) => {
  fn();
  const all = Array.from({ length: runs }, () => {
    const t = performance.now();
    fn();
    return performance.now() - t;
  }).sort((a, b) => a - b);
  console.log(
    `${name}: median ${all[runs >> 1]!.toFixed(2)} ms, 95th percentile ${all[Math.floor(runs * 0.95)]!.toFixed(2)} ms`,
  );
};

it.runIf(process.env.BENCH)("timings", () => {
  const many = Array.from({ length: 10_000 }, (_, i) => ({
    ...sampleEvents[i % sampleEvents.length]!,
    event_id: `${i}`,
    sequence: i + 1,
  }));
  time("replay 10,000 events", 20, () => replay(many, sampleRun));
  const crew = Array.from(
    { length: 33 },
    (_, i) =>
      ({
        id: `${i}`,
        tier: i === 0 ? "lead" : i < 9 ? "discipline" : "helper",
        reportsTo: i ? (i < 9 ? "0" : `${1 + (i % 8)}`) : undefined,
      }) as Agent,
  );
  time("lay out 33 agents", 50, () => layoutCrew(crew));
  const items = Array.from({ length: 8 }, (_, i) => ({
    id: `${i}`,
    outline: circleOutline({ x: 300 + i * 40, y: 300 }, 50),
    w: 156,
    h: 114,
    gap: 22,
  }));
  time("place 8 agents beside parts", 200, () => placeAround(items, { x: 0, y: 0, w: 1100, h: 780 }, []));
  const { parts } = build();
  const camera = new PerspectiveCamera(26, 1.4, 10, 4000);
  camera.position.set(-300, 300, 700);
  camera.lookAt(0, 40, 0);
  let points = 0;
  for (const p of parts)
    p.object.traverse((o) => {
      points +=
        (o as unknown as { geometry?: { attributes: { position: { count: number } } } }).geometry?.attributes.position
          .count ?? 0;
    });
  time(`outline 6 parts, ${points} points`, 200, () => sceneSurface(parts, camera, 1100, 780));
  const large = () => [{ id: "l", label: "L", object: new Mesh(new SphereGeometry(80, 499, 399)) }];
  const one = large();
  const count = one[0]!.object.geometry.getAttribute("position").count;
  time(`outline 1 part of ${count} points`, 50, () => sceneSurface(one, camera, 1100, 780));
  const fresh = Array.from({ length: 11 }, large);
  time("the same, seen for the first time", 10, () => sceneSurface(fresh.pop()!, camera, 1100, 780));
});
