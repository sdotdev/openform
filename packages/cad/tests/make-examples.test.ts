// Writes the folders of the examples that are products of their own, from ../examples.
// It only runs when asked: MAKE_EXAMPLES=1 npx vitest run packages/cad/tests/make-examples
// The firmware comes from trials/0.3-uno/scripts/build-firmware.ts, which this runs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { madeFiles } from "../../../apps/desktop/src/cad/files.ts";
import { known, recordOf } from "../../library/src/index.ts";
import { car } from "../examples/car.ts";
import { lamp } from "../examples/desk-lamp.ts";
import { everyPart } from "../examples/every-part.ts";
import { flower } from "../examples/flower.ts";
import { robotArm } from "../examples/robot-arm.ts";
import { rocket } from "../examples/rocket.ts";
import { cat } from "../examples/waving-cat.ts";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";
import { routeWires } from "./wire-routes.ts";

type Point = [number, number, number];
type Turn = [number, number, number, number];
export type Definition = {
  // False where the wires' ties are final as written, and no points are added to lead them round parts.
  routed?: false;
  key: string;
  name: string;
  tagline: string;
  summary: string;
  brand: { tagline: string; shape: string; letters: string; ink: string; paper: string };
  brief: string;
  // Left out, with the sketch and the run, by a product that is only looked at.
  chassis?: { name: string; code: string };
  pieces: [id: string, entry: string, name: string, at: Point, turn?: Turn][];
  // mirrored: its motor faces the other way, and turns the wheel backwards for the same voltage.
  wheels?: { id: string; motor: string; wheel: string; about: Point; mirrored?: boolean }[];
  // Parts made from code besides the chassis, drawn where they stand.
  custom?: { id: string; name: string; code: string }[];
  // Joints a servo turns, and joints geared to one of those. range is from how the child is
  // drawn, in degrees, or in mm when it slides.
  turns?: {
    id: string;
    name: string;
    motor?: string;
    // Geared: this joint is at ratio times that one, in mm for each degree when it slides.
    follows?: [joint: string, ratio: number];
    slides?: boolean;
    child: string;
    about: Point;
    axis: Point;
    // Left out for a wheel, which goes round and round.
    range?: [number, number];
    // Added to the motor's angle, and where the joint is before a run moves it (else range[0]).
    offset?: number;
    start?: number;
  }[];
  // A guide written by hand, such as one that follows a video, in place of the one worked out.
  // wires are "from.pin>to.pin".
  steps?: {
    slug: string;
    title: string;
    instruction: string;
    more?: string;
    pieces?: string[];
    wires?: string[];
    action?: object;
  }[];
  // Custom parts that rest on the desk by themselves, such as a remote on its cable.
  loose?: string[];
  // Parts that are one thing in the hand with another, such as its colours: one step, in these words.
  with?: Record<string, { pieces: string[]; says: string }>;
  // Printed parts that go in after everything else, each with its own words.
  last?: Record<string, string>;
  // How a person powers and works it, in one sentence: the last step of the build guide.
  use?: string;
  // Which part a piece or a custom part is fixed to, if not the chassis.
  on?: Record<string, string>;
  places: Record<string, Record<string, Point>>;
  // via: the points a wire is led through, to keep it clear of what moves.
  wires: [from: string, to: string, colour: string, via?: Point[], viaOn?: (string | null)[]][];
  sketch?: string;
  // One thing is pressed, or the inputs are given one by one, or neither: it goes by itself.
  run?: { name: string; seconds: number; press?: string; inputs?: unknown[] };
  // Its web page in app/, one button for each letter that the sketch reads from the serial port.
  app?: [label: string, send: string, hold?: { release?: string; keys?: string }][];
  // Joysticks of that page, worked by the mouse or by four keys (up, left, down, right). Each
  // sends a letter when pushed over, and one of `rest` (up and down, then sideways) when let go.
  // `does` says what its keys move.
  sticks?: {
    name: string;
    keys: string;
    up: string;
    left: string;
    down: string;
    right: string;
    rest: string;
    does: string;
  }[];
};

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DATE = "2026-12-31";
const AT = `${DATE}T12:00:00Z`;
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const chosen = { supplied_by: "openform", obtained: "estimate", source: "Chosen for this example.", date: DATE };
const nobody = { state: "unknown", reason: "Not measured yet." };

// The build guide: each thing fitted after what it sits on, then its wires, the sketch and a try.
function guide(made: Definition) {
  if (made.steps) {
    const ids = made.steps.map((s, n) => `${String(n + 1).padStart(2, "0")}-${s.slug}`);
    return made.steps.map(({ slug: _, wires, ...body }, n) => ({
      id: ids[n] as string,
      body: {
        ...body,
        ...(wires && { wires: wires.map((w) => w.replace(">", "-to-").replace(/\./g, "-")) }),
        after: n ? [ids[n - 1]] : [],
      },
    }));
  }
  const items = [
    ...(made.custom ?? []).map((c) => ({ id: c.id, name: c.name, printed: true })),
    ...made.pieces.map(([id, , name]) => ({ id, name, printed: false })),
  ];
  const chassis = made.chassis?.name ?? "";
  const under = (id: string) =>
    made.turns?.find((t) => t.child === id)?.motor ??
    made.wheels?.find((w) => w.wheel === id)?.motor ??
    made.on?.[id] ??
    "chassis";
  const names = new Map([["chassis", chassis], ...items.map((i) => [i.id, i.name] as const)]);
  const steps: { id: string; body: object }[] = [];
  const step = (slug: string, body: object) => {
    const id = `${String(steps.length + 1).padStart(2, "0")}-${slug}`;
    steps.push({ id, body: { ...body, after: steps.length ? [steps.at(-1)!.id] : [] } });
  };
  const called = (id: string) => (names.get(id) as string).toLowerCase();
  step("chassis", {
    title: `Print the ${called("chassis")}`,
    instruction: `Print the ${called("chassis")} and set it on the table.`,
    pieces: ["chassis"],
  });
  // A wire goes in with the later of its two pieces. The Uno and the batteries come out
  // with the first piece that is wired to them, so that nothing lies about unused.
  const hub = (id: string) => id === "board" || id.startsWith("battery");
  const ends = (w: (typeof made.wires)[number]) => [w[0], w[1]].map((end) => end.split(".")[0] as string);
  const fitted = new Set(["chassis"]);
  const connected = new Set<object>();
  while (items.length) {
    const ready = (i: (typeof items)[number]) => made.loose?.includes(i.id) || fitted.has(under(i.id));
    const later = (i: (typeof items)[number]) => made.last?.[i.id] !== undefined;
    let at = items.findIndex((i) => !hub(i.id) && ready(i) && !later(i));
    if (at < 0) at = items.findIndex((i) => ready(i) && !later(i));
    if (at < 0) at = items.findIndex(ready);
    if (at < 0) throw new Error(`${made.key}: nothing holds ${items[0]?.id}`);
    const [item] = items.splice(at, 1) as [(typeof items)[number]];
    const near = made.wires.filter((w) => ends(w).includes(item.id)).flatMap(ends);
    const along = items.filter((i) => hub(i.id) && near.includes(i.id));
    for (const other of along) items.splice(items.indexOf(other), 1);
    const together = made.with?.[item.id];
    const same = items.filter((i) => together?.pieces.includes(i.id));
    for (const other of same) items.splice(items.indexOf(other), 1);
    const taken = [item, ...along, ...same];
    for (const i of taken) fitted.add(i.id);
    const wires = made.wires.filter((w) => !connected.has(w) && ends(w).every((e) => fitted.has(e)));
    for (const w of wires) connected.add(w);
    const where = made.loose?.includes(item.id)
      ? "set it beside the product"
      : `fit it on the ${called(under(item.id))}`;
    const also = along.length
      ? ` Put the ${along.map((i) => i.name.toLowerCase()).join(" and the ")} in place too.`
      : "";
    const join = wires.length ? ` Connect the ${wires.length === 1 ? "wire" : `${wires.length} wires`} shown.` : "";
    step(item.id, {
      title: `Fit the ${item.name.toLowerCase()}`,
      instruction:
        made.last?.[item.id] ??
        together?.says ??
        `${item.printed ? "Print" : "Take"} the ${item.name.toLowerCase()} and ${where}.${also}${join}`,
      pieces: taken.map((i) => i.id),
      wires: wires.map(([a, b]) => `${a}-to-${b}`.replace(/\./g, "-")),
    });
  }
  step("sketch", {
    title: "Put the sketch on the Uno",
    instruction: "Plug the Uno into your computer by USB and upload the sketch from openform.",
    action: { do: "plug", into: "board" },
  });
  step("use", { title: "Power it and try it", instruction: made.use ?? "", action: { do: "test" } });
  return steps;
}

async function write(made: Definition, client: CadClient) {
  const folder = join(ROOT, "crates/core/src/example", made.key);
  rmSync(folder, { recursive: true, force: true });
  const files: string[] = [];
  // Git must not change what results hold, which are known by their hashes.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, ".gitattributes"), "artifacts/files/* -text\n");
  const put = (path: string, data: unknown) => {
    const to = join(folder, path);
    mkdirSync(dirname(to), { recursive: true });
    const raw = typeof data === "string" || data instanceof Uint8Array;
    writeFileSync(to, raw ? (data as string | Uint8Array) : `${JSON.stringify(data, null, 2)}\n`);
    files.push(path);
  };
  const artifact = (
    id: string,
    name: string,
    kind: string,
    about: object | undefined,
    more: object,
    contents: [string, Uint8Array | string][],
  ) => {
    const listed = contents.map(([path, data]) => {
      const bytes = Buffer.from(data);
      if (!files.includes(`artifacts/files/${sha(bytes)}`)) put(`artifacts/files/${sha(bytes)}`, bytes);
      return { path, bytes: bytes.length, sha256: sha(bytes) };
    });
    const latest = { version: 1, made_at: AT, made_by: { who: "openform" }, sources: [], ...more, files: listed };
    put(`artifacts/${id}.json`, { id, name, kind, ...(about && { about }), latest });
    return listed;
  };
  const from = (artifact_id: string, contents: { path: string; sha256: string }[]) => ({
    source: { from: "artifact", artifact_id },
    revision: sha(contents.map((f) => `${f.sha256} ${f.path}\n`).join("")),
  });

  const shape = async (id: string, name: string, code: string) => {
    const at = `cad/${name}`;
    const listed = artifact(`${id}-code`, `${name}, the file`, "shape", { record: "part", id }, {}, [
      [`${at}/${name}.js`, code],
      [`${at}/source.json`, '{"format":1}\n'],
    ]);
    const { step, sizes } = await client.run({ job: "build", code, date: DATE });
    const out = await client.run({ job: "make", bytes: step, date: DATE });
    const contents = madeFiles(at, out, { step, sizes }).map(({ path, content }): [string, Buffer] => [
      path,
      Buffer.from(content.content, content.as === "base64" ? "base64" : "utf8"),
    ]);
    artifact(
      `${id}-shape`,
      `${name}, the shape`,
      "shape",
      { record: "part", id },
      { tool: { name: "openform CAD", version: "1" }, sources: [from(`${id}-code`, listed)] },
      contents,
    );
    return out.geometry;
  };

  put("openform.json", { schema_version: 4, id: made.key, name: made.name, created_at: AT, up: [0, 0, 1] });
  put("brief.md", `${made.brief}\n`);
  if (made.app) {
    const page = readFileSync(join(ROOT, "packages/cad/examples/app.html"), "utf8");
    const buttons = made.app.map(
      ([label, send, more]) =>
        `<button type="button" data-send="${send}"${Object.entries(more ?? {})
          .map(([name, value]) => ` data-${name}="${value}"`)
          .join("")} disabled>${label}</button>`,
    );
    const sticks = (made.sticks ?? []).map(({ name, ...how }) => {
      const data = Object.entries(how).map(([key, value]) => `data-${key}="${value}"`);
      return `<div class="stick" role="group" tabindex="0" aria-label="${name}" data-stick="${name}" ${data.join(" ")}><span></span></div>`;
    });
    const filled = page
      .replaceAll("{{name}}", made.name)
      .replace(
        "{{sticks}}",
        sticks.length
          ? `<div class="sticks">\n    ${sticks.join("\n    ")}\n  </div>\n  <p>${made.sticks?.map((s) => s.does).join(". ")}. Space picks up or lets go.</p>`
          : "",
      )
      .replace("{{buttons}}", buttons.join("\n    "));
    put("app/index.html", filled);
  }
  put("brand.json", { format: 1, name: made.name, ...made.brand, gap_mm: 4, card_um: 500 });
  put("dossier.json", {
    tagline: made.tagline,
    summary: made.summary,
    concepts: [],
    areas: [],
    constraints: [],
    assumptions: [],
    questions: [],
    by: "openform, for this example",
  });
  put(
    "materials/pla.json",
    JSON.parse(readFileSync(join(ROOT, "crates/core/src/example/desk-arm/materials/pla.json"), "utf8")),
  );

  const chassis = made.chassis ? [{ id: "chassis", ...made.chassis }] : [];
  for (const { id, name, code } of [...chassis, ...(made.custom ?? [])]) {
    const geometry = await shape(id, name, code);
    put(`parts/${id}.json`, {
      id,
      name,
      count: 1,
      mass: { from: "calculated", material_id: "pla", process: { process: "solid" }, geometry, masses: [] },
      pins: [],
      joined_pins: [],
      shared_limits: [],
      settings: {},
    });
  }
  const place = (id: string, part_id: string, name: string, at_mm: Point, turn: Turn, held: boolean) =>
    put(`instances/${id}.json`, { id, part_id, name, place: { state: "known", at_mm, turn }, held });
  const fix = (id: string, name: string) => {
    const parent = made.on?.[id] ?? "chassis";
    put(`joints/${id}-on-${parent}.json`, {
      id: `${id}-on-${parent}`,
      name: `${name} on ${parent}`,
      parent,
      child: id,
      moves: { motion: "fixed" },
    });
  };
  const moving = new Set([...(made.turns ?? []).map((t) => t.child), ...(made.wheels ?? []).map((w) => w.wheel)]);
  for (const { id, name } of chassis) place(id, id, name, [0, 0, 0], [0, 0, 0, 1], true);
  for (const { id, name } of made.custom ?? []) {
    const loose = made.loose?.includes(id) ?? false;
    place(id, id, name, [0, 0, 0], [0, 0, 0, 1], loose);
    if (!moving.has(id) && !loose) fix(id, name);
  }

  // Pieces made from the same entry share one part.
  const parts = new Map<string, string>();
  for (const [id, entry, name, at, turn = [0, 0, 0, 1]] of made.pieces) {
    let part = parts.get(entry);
    if (!part) {
      const found = known(entry);
      if (!found?.shape) throw new Error(`no shape for ${entry}`);
      const count = made.pieces.filter((p) => p[1] === entry).length;
      part = count > 1 ? (id.split("-")[0] as string) : id;
      parts.set(entry, part);
      const record = recordOf(found, part, count > 1 ? found.name : name, count);
      for (const pin of record.pins) {
        const at_mm = made.places[part]?.[pin.id];
        if (at_mm)
          pin.place = {
            state: "known",
            at_mm,
            evidence: { ...chosen, source: "Read off the simple shape drawn for this example." },
          } as typeof pin.place;
      }
      put(`parts/${part}.json`, record);
      await shape(part, found.name, found.shape);
    }
    place(id, part, name, at, turn as Turn, !made.chassis);
    if (made.chassis && !moving.has(id)) fix(id, name);
  }
  const efficiency = { state: "known", number: 1, unit: "1", evidence: chosen };
  const degrees = (number: number) => ({ state: "known", number, unit: "deg", evidence: chosen });
  const mm = (number: number) => ({ state: "known", number, unit: "mm", evidence: chosen });
  const joint = (
    id: string,
    name: string,
    motor: string | undefined,
    child: string,
    about_mm: Point,
    axis: Point,
    range?: [number, number],
    more: { follows?: [string, number]; slides?: boolean; mirrored?: boolean; offset?: number } = {},
  ) =>
    put(`joints/${id}.json`, {
      id,
      name,
      parent: motor ?? made.on?.[child] ?? "chassis",
      child,
      moves: more.slides
        ? { motion: "slides", axis, lowest: mm(range![0]), highest: mm(range![1]), friction: nobody, to_start: nobody }
        : {
            motion: "turns",
            about_mm,
            axis,
            lowest: range ? degrees(range[0]) : nobody,
            highest: range ? degrees(range[1]) : nobody,
            friction: nobody,
            to_start: nobody,
          },
      ...(motor && { driven_by: { motor, ratio: more.mirrored ? -1 : 1, offset: more.offset ?? 0, efficiency } }),
      ...(more.follows && { follows: { joint: more.follows[0], ratio: more.follows[1] } }),
    });
  for (const w of made.wheels ?? []) {
    const name = `${w.id[0]?.toUpperCase()}${w.id.slice(1)} axle`;
    joint(`${w.id}-axle`, name, w.motor, w.wheel, w.about, [0, 1, 0], undefined, w);
  }
  for (const t of made.turns ?? []) joint(t.id, t.name, t.motor, t.child, t.about, t.axis, t.range, t);
  for (const [a, b, colour, via, viaOn] of made.wires) {
    const end = (text: string) => ({ instance_id: text.split(".")[0], pin_id: text.split(".")[1] });
    const id = `${a}-to-${b}`.replace(/\./g, "-");
    put(`wires/${id}.json`, {
      id,
      from: end(a),
      to: end(b),
      colour,
      ...(via && { via }),
      ...(viaOn && { via_on: viaOn }),
    });
  }
  if (made.routed !== false && made.wires.length) routeWires(folder);

  if (!made.sketch || !made.run) return index();
  for (const step of guide(made)) put(`steps/${step.id}.json`, step.body);

  const ino = join(ROOT, "trials/0.3-uno/build", `${made.key}.ino`);
  mkdirSync(dirname(ino), { recursive: true });
  writeFileSync(ino, made.sketch);
  const built = spawnSync(process.execPath, ["scripts/build-firmware.ts", ino], {
    cwd: join(ROOT, "trials/0.3-uno"),
    encoding: "utf8",
  });
  if (built.status !== 0) throw new Error(built.stdout + built.stderr);
  const sketch = artifact("sketch", `${made.name} sketch`, "sketch", undefined, {}, [
    [`firmware/${made.key}.ino`, made.sketch],
  ]);
  artifact(
    "firmware",
    `${made.name} firmware`,
    "firmware",
    undefined,
    { tool: { name: "arduino:avr", version: "1.8.6" }, sources: [from("sketch", sketch)] },
    [[`firmware/${made.key}.hex`, readFileSync(ino.replace(/ino$/, "hex"))]],
  );
  put("simulations/press.json", {
    id: "press",
    name: made.run.name,
    boards: [{ instance_id: "board", firmware: { artifact_id: "firmware", version: 1 } }],
    start: [
      ...(made.wheels ?? []).map((w) => ({ joint_id: `${w.id}-axle`, position: 0 })),
      ...(made.turns ?? []).map((t) => ({ joint_id: t.id, position: t.start ?? t.range?.[0] ?? 0 })),
    ],
    contact: "is_reported",
    inputs:
      made.run.inputs ??
      (made.run.press
        ? [
            { at_seconds: 0.5, input: { input: "press", instance_id: made.run.press } },
            { at_seconds: 0.8, input: { input: "let_go", instance_id: made.run.press } },
          ]
        : []),
    seconds: made.run.seconds,
  });
  index();

  // The list of the files, which the program takes them in by.
  function index() {
    const list = files.sort().map((f) => `    "${f}",`);
    writeFileSync(
      join(ROOT, "crates/core/src", `example_${made.key}.rs`),
      `// Written by packages/cad/tests/make-examples.test.ts.\nfiles![\n    "${made.key}",\n${list.join("\n")}\n]\n`,
    );
  }
}

test.runIf(process.env.MAKE_EXAMPLES)(
  "writes the examples",
  async () => {
    const client = new CadClient(() => thread());
    try {
      for (const made of [cat, car, lamp, rocket, flower, robotArm, everyPart].filter(
        (m) => !process.env.ONLY || m.key === process.env.ONLY,
      ))
        await write(made, client);
    } finally {
      client.close();
    }
  },
  600_000,
);
