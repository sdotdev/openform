// Draws each library part from its own shape, for the pictures of the wiring. Run it after a shape changes:
// MAKE_PICTURES=1 npx vitest run packages/library/tests/pictures
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { CadClient } from "@openform/cad";
import { afterAll, expect, test } from "vitest";
import { thread } from "../../cad/tests/thread.ts";
import { LIBRARY } from "../src/index.ts";

const OUT = new URL("../../../apps/desktop/src/wiring/pictures/parts/", import.meta.url);
const client = new CadClient(() => thread());
afterAll(() => client.close());

/** Seen from above and tipped back this far, so that heights are seen too. */
const TILT = 32;
/** How far a part is turned first, where its front would else be edge on. */
const TURNED: Record<string, number> = { "distance-hc-sr04": -90 };
/** These have drawings made by hand, which say more: a resistor's bands, the Uno's printed names. */
const DRAWN_BY_HAND = /^(arduino-uno-r3|led-red-5mm|resistor|push-button)$|^(screw|nut|washer|insert)-/;

// A part with no picture shows in the wiring as a bare box that nobody can tell apart.
test("every part has a picture", () => {
  const drawn = JSON.parse(readFileSync(new URL("sizes.json", OUT), "utf8"));
  const without = LIBRARY.filter(({ id }) => !DRAWN_BY_HAND.test(id) && !drawn[id]).map(({ id }) => id);
  expect(without).toEqual([]);
});

test.runIf(process.env.MAKE_PICTURES)(
  "draws every part",
  async () => {
    mkdirSync(OUT, { recursive: true });
    const sizes: Record<string, { yaw: number; tilt: number; box: number[] }> = {};
    for (const { id, shape } of LIBRARY) {
      if (DRAWN_BY_HAND.test(id)) continue;
      const { step } = await client.run({ job: "build", code: shape, date: "2026-12-31" });
      const { view } = await client.run({ job: "make", bytes: step, date: "2026-12-31" });
      const yaw = TURNED[id] ?? 0;
      const { png, box } = picture(view, yaw, TILT);
      writeFileSync(new URL(`${id}.png`, OUT), png);
      sizes[id] = { yaw, tilt: TILT, box };
    }
    writeFileSync(new URL("sizes.json", OUT), `${JSON.stringify(sizes, null, 2)}\n`);
  },
  600_000,
);

interface View {
  positions: Float32Array;
  triangles: Uint32Array;
  colours: { triangles: number; colour: string | null }[];
}

/** The triangles seen from one side, nearest last, with a dark line where one thing ends before another. */
function picture({ positions, triangles, colours }: View, yaw: number, tilt: number) {
  const [a, t] = [(yaw * Math.PI) / 180, (tilt * Math.PI) / 180];
  const seen = new Float64Array(positions.length);
  for (let n = 0; n < positions.length; n += 3) {
    const [x, y, z] = [positions[n] as number, positions[n + 1] as number, positions[n + 2] as number];
    const [u, v] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    // Across, down the screen, and towards the eye.
    seen.set([u, -(v * Math.cos(t) + z * Math.sin(t)), z * Math.cos(t) - v * Math.sin(t)], n);
  }
  const ends = [0, 1].map((k) => {
    const all = Array.from({ length: seen.length / 3 }, (_, n) => seen[3 * n + k] as number);
    return [Math.min(...all), Math.max(...all)] as const;
  });
  const [[left, right], [top, bottom]] = ends as [readonly [number, number], readonly [number, number]];
  // Twice the size it is kept at, then halved, which smooths the edges.
  const scale = (2 * 440) / Math.max(right - left, bottom - top);
  const [wide, high] = [Math.ceil(((right - left) * scale) / 2) * 2, Math.ceil(((bottom - top) * scale) / 2) * 2];
  const depth = new Float64Array(wide * high).fill(-Infinity);
  const paint = new Uint8Array(4 * wide * high);
  let first = 0;
  for (const { triangles: count, colour } of colours) {
    const hex = Number.parseInt((colour ?? "#9aa0a8").slice(1), 16);
    const rgb = [hex >> 16, (hex >> 8) & 255, hex & 255];
    for (let f = first; f < first + count; f++) {
      const [p, q, r] = [0, 1, 2].map((k) => {
        const n = 3 * (triangles[3 * f + k] as number);
        return [((seen[n] as number) - left) * scale, ((seen[n + 1] as number) - top) * scale, seen[n + 2] as number];
      }) as [number[], number[], number[]];
      const area = (q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!);
      if (Math.abs(area) < 1e-9) continue;
      // Its face, for the light on it: from the upper left, with y flipped back and depth in scaled units.
      const e = [q[0]! - p[0]!, p[1]! - q[1]!, (q[2]! - p[2]!) * scale];
      const g = [r[0]! - p[0]!, p[1]! - r[1]!, (r[2]! - p[2]!) * scale];
      let normal = [e[1]! * g[2]! - e[2]! * g[1]!, e[2]! * g[0]! - e[0]! * g[2]!, e[0]! * g[1]! - e[1]! * g[0]!];
      if (normal[2]! < 0) normal = normal.map((v) => -v);
      const long = Math.hypot(...normal) || 1;
      const lit = 0.5 + 0.6 * Math.max(0, (-0.35 * normal[0]! + 0.45 * normal[1]! + 0.82 * normal[2]!) / long);
      const shade = rgb.map((c) => Math.min(255, Math.round(c * lit)));
      for (
        let y = Math.max(0, Math.floor(Math.min(p[1]!, q[1]!, r[1]!)));
        y < Math.min(high, Math.ceil(Math.max(p[1]!, q[1]!, r[1]!)));
        y++
      ) {
        for (
          let x = Math.max(0, Math.floor(Math.min(p[0]!, q[0]!, r[0]!)));
          x < Math.min(wide, Math.ceil(Math.max(p[0]!, q[0]!, r[0]!)));
          x++
        ) {
          const w = (m: number[], n: number[]) =>
            ((n[0]! - m[0]!) * (y + 0.5 - m[1]!) - (n[1]! - m[1]!) * (x + 0.5 - m[0]!)) / area;
          const [i, j, k] = [w(q, r), w(r, p), w(p, q)];
          if (i < -1e-6 || j < -1e-6 || k < -1e-6) continue;
          const z = i * p[2]! + j * q[2]! + k * r[2]!;
          const at = y * wide + x;
          if (z <= depth[at]!) continue;
          depth[at] = z;
          paint.set([...shade, 255], 4 * at);
        }
      }
    }
    first += count;
  }
  const small = new Uint8Array((wide / 2) * (high / 2) * 4);
  for (let y = 0; y < high / 2; y++) {
    for (let x = 0; x < wide / 2; x++) {
      const four = [0, 1, wide, wide + 1].map((n) => 2 * y * wide + 2 * x + n);
      const full = four.filter((n) => paint[4 * n + 3]);
      if (!full.length) continue;
      const deep = full.map((n) => depth[n]!);
      // A step in depth is the edge of something: darker there.
      const beside = [-2, 2, -2 * wide, 2 * wide].map((n) => depth[four[0]! + n] ?? -Infinity);
      const edge = beside.some((d) => Math.max(...deep) - d > 0.7 && d !== -Infinity) ? 0.55 : 1;
      const at = 4 * (y * (wide / 2) + x);
      for (let k = 0; k < 3; k++)
        small[at + k] = (full.reduce((s, n) => s + paint[4 * n + k]!, 0) / full.length) * edge;
      small[at + 3] = (255 * full.length) / 4;
    }
  }
  const box = [left, top, right, bottom].map((v) => Math.round(v * 100) / 100);
  return { png: png(small, wide / 2, high / 2), box };
}

function png(rgba: Uint8Array, wide: number, high: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(wide, 0);
  head.writeUInt32BE(high, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((wide * 4 + 1) * high);
  for (let y = 0; y < high; y++) rows.set(rgba.subarray(4 * wide * y, 4 * wide * (y + 1)), (wide * 4 + 1) * y + 1);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
