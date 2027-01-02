// Writes the folders of the examples that are products of their own, from ../examples.
// It only runs when asked: MAKE_EXAMPLES=1 npx vitest run packages/cad/tests/make-examples
// The firmware comes from trials/0.3-uno/scripts/build-firmware.ts, which this runs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PrintSettings, Project } from "@openform/contracts";
import { test } from "vitest";
import { madeFiles } from "../../../apps/desktop/src/cad/files.ts";
import { known, recordOf } from "../../library/src/index.ts";
import { madeFor } from "../../materials/src/mass.ts";
import { DEFAULT_PRINT } from "../../materials/src/print.ts";
import { calculator } from "../examples/calculator.ts";
import { car } from "../examples/car.ts";
import { lamp } from "../examples/desk-lamp.ts";
import { deskRobot } from "../examples/desk-robot.ts";
import { drawingRobot } from "../examples/drawing-robot.ts";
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
  // False where the wires are tied by hand: points are then added only next to their pins.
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
  // Bought parts that are not in the library: the record and shape code a piece's entry stands for.
  own?: Record<string, { record: object; shape: string }>;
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
  // How a person powers and works it, in one sentence: the try-out step of the build guide.
  use?: string;
  // How a piece goes in, where the ready-made words are not enough: how it is held and reached.
  fit?: Record<string, string>;
  // The words of the step that loads the sketch, where the ready-made ones are not enough.
  upload?: string;
  // Things a person needs for a piece's step, such as its screws.
  needs?: Record<string, string[]>;
  // A step done just before a piece goes in, such as loading a board's program.
  before?: Record<string, { slug: string; title: string; instruction: string; action: object }>;
  // The words of the last step, where the product is closed up or turned to face you.
  finish?: string;
  /** How each printed part is printed, by its id, where it differs from the ordinary settings. */
  print?: Record<string, Partial<PrintSettings>>;
  // Which part a piece or a custom part is fixed to, if not the chassis.
  on?: Record<string, string>;
  places: Record<string, Record<string, Point>>;
  // via: the points a wire is led through, to keep it clear of what moves.
  wires: [from: string, to: string, colour: string, via?: Point[], viaOn?: (string | null)[]][];
  sketch?: string;
  // One thing is pressed, or the inputs are given one by one, or neither: it goes by itself.
  run?: { name: string; seconds: number; press?: string; inputs?: unknown[] };
  /** A page of its own for app/index.html, by its path in the repository, in place of the plain one. */
  page?: string;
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

type Step = Record<string, unknown> & { title: string; instruction: string; action?: { do: string } };
const recipes = JSON.parse(readFileSync(join(ROOT, "crates/tools/skills/steps.json"), "utf8")) as Record<string, Step>;

// A ready-made step with its {words} filled in, which the AI copies from the same file.
function recipe(name: string, words: Record<string, string> = {}): Step {
  const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, key: string) => words[key] as string);
  const made = structuredClone(recipes[name]) as Step;
  return { ...made, title: fill(made.title), instruction: fill(made.instruction) };
}

// The build guide: the wires made ready, each thing soldered and then fitted after what it sits
// on, the sketch, a try, and the product tidied up and finished.
function guide(made: Definition) {
  const steps: { id: string; body: object }[] = [];
  const step = (slug: string, body: object) => {
    const id = `${String(steps.length + 1).padStart(2, "0")}-${slug}`;
    steps.push({ id, body: { ...body, after: steps.length ? [steps.at(-1)!.id] : [] } });
  };
  const named = (wire: string) => wire.replace(">", "-to-").replace(/\./g, "-");
  if (made.steps) {
    for (const { slug, wires, ...body } of made.steps)
      step(slug, { ...body, ...(wires && { wires: wires.map(named) }) });
    return steps;
  }
  const items = [
    ...(made.custom ?? []).map((c) => ({ id: c.id, name: c.name, entry: "" })),
    ...made.pieces.map(([id, entry, name]) => ({ id, name, entry })),
  ];
  const chassis = made.chassis?.name ?? "";
  const motor = (id: string) =>
    made.turns?.find((t) => t.child === id)?.motor ?? made.wheels?.find((w) => w.wheel === id)?.motor;
  const under = (id: string) => motor(id) ?? made.on?.[id] ?? "chassis";
  const names = new Map([["chassis", chassis], ...items.map((i) => [i.id, i.name] as const)]);
  const lower = (name: string) =>
    name
      .toLowerCase()
      .replace(/\buno\b/, "Uno")
      .replace("xiao esp32-s3 sense", "XIAO ESP32-S3 Sense");
  const called = (id: string) => lower(names.get(id) as string);
  const entries = new Map(items.map((i) => [i.id, i.entry]));
  // What a jumper's plug goes onto needs no solder: the Uno, a servo's plug and a module's pins.
  const plugs = (id: string) => /^(arduino|servo|joystick)/.test(entries.get(id) ?? "");
  const wireId = (w: (typeof made.wires)[number]) => named(`${w[0]}>${w[1]}`);
  const pinLabel = (end: string) => {
    const [id, pin] = end.split(".") as [string, string];
    const entry = known(entries.get(id) as string);
    const own = made.own?.[entries.get(id) as string]?.record as ReturnType<typeof recordOf> | undefined;
    const record = own ?? (entry && recordOf(entry, id, entry.name, 1));
    return record?.pins.find((p) => p.id === pin)?.label || pin;
  };
  // A wire goes in with the later of its two pieces. The Uno and the batteries come out
  // just before the first piece that is wired to them, so that nothing lies about unused.
  const hub = (id: string) => id === "board" || id.startsWith("battery");
  const ends = (w: (typeof made.wires)[number]) => [w[0], w[1]].map((end) => end.split(".")[0] as string);
  // Every printed part is printed first, while nothing else is waiting for it.
  const printed = [chassis, ...(made.custom ?? []).map((c) => c.name)].map(lower);
  const first = made.custom?.length
    ? recipe("print-all", { parts: printed.join(", ") })
    : recipe("print", { part: called("chassis") });
  step("chassis", { ...first, pieces: ["chassis"] });
  if (made.wires.length) {
    step("cut", { ...recipe("cut"), wires: made.wires.map(wireId) });
    step("strip", { ...recipe("strip"), wires: made.wires.map(wireId) });
  }
  const fitted = new Set(["chassis"]);
  const connected = new Set<object>();
  let soldered = 0;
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
    const place = (pieces: typeof items) => {
      const [first] = pieces as [(typeof items)[number]];
      const what = pieces.map((i) => lower(i.name)).join(" and the ");
      const where = made.loose?.includes(first.id) ? "table" : called(under(first.id));
      const body = recipe("place", { part: what, on: where });
      const own = made.fit?.[first.id];
      const said = own ?? body.instruction;
      const many = said.replace("its place", "their places").replace("holds it", "holds them");
      return { ...body, instruction: pieces.length > 1 ? many : said, pieces: pieces.map((i) => i.id) };
    };
    for (const i of along) fitted.add(i.id);
    const taken = [item, ...same];
    for (const i of taken) fitted.add(i.id);
    const wires = made.wires.filter((w) => !connected.has(w) && ends(w).every((e) => fitted.has(e)));
    for (const w of wires) connected.add(w);
    // Solder joints are made before the piece goes in, while the iron can still reach them.
    // A battery has one lead of each colour, so all its wires join it at once.
    for (const battery of [...along, ...taken].filter((i) => i.id.startsWith("battery"))) {
      const at = made.wires.flatMap((w) =>
        [w[0], w[1]].filter((end) => end.startsWith(`${battery.id}.`)).map((end) => ({ w, pin: pinLabel(end) })),
      );
      for (const pin of new Set(at.map((j) => j.pin))) {
        const joined = at.filter((j) => j.pin === pin).map((j) => j.w);
        const [w] = joined as [(typeof made.wires)[number]];
        const other = ends(w).find((end) => end !== battery.id) as string;
        const words = { colour: w[2], to: called(other), part: called(battery.id), pin, leg: `${pin} lead` };
        const body = recipe(joined.length > 1 ? "leads" : "solder", words);
        step(`solder-${++soldered}`, { ...body, action: { do: "solder", at: battery.id }, wires: joined.map(wireId) });
      }
    }
    for (const w of made.wires) {
      for (const end of [w[0], w[1]]) {
        const id = end.split(".")[0] as string;
        if (plugs(id) || id.startsWith("battery") || !taken.some((i) => i.id === id)) continue;
        const label = pinLabel(end);
        // A resistor's legs are alike.
        const leg = label === "a" ? "one leg" : label === "b" ? "other leg" : `${label} leg`;
        const other = ends(w).find((part) => part !== id) as string;
        const body = recipe("solder", { colour: w[2], to: called(other), part: called(id), leg });
        step(`solder-${++soldered}`, { ...body, action: { do: "solder", at: id }, wires: [wireId(w)] });
      }
    }
    // The joints are made on the table, so the boards come out only after them.
    if (along.length) step(along.map((i) => i.id).join("-"), place(along));
    const kind = item.entry.startsWith("servo")
      ? "servo"
      : /^(led|push-button|knob|buzzer)/.test(item.entry)
        ? "panel"
        : item.entry
          ? "place"
          : motor(item.id)
            ? "shaft"
            : made.turns?.some((t) => t.child === item.id)
              ? "pivot"
              : "glue";
    const words = { part: lower(item.name), on: made.loose?.includes(item.id) ? "table" : called(under(item.id)) };
    const out = { title: `Set out the ${words.part}`, instruction: `Set the ${words.part} on the table.` };
    const body = item.entry || !made.loose?.includes(item.id) ? recipe(kind, words) : out;
    const own = made.fit?.[item.id] ?? made.last?.[item.id] ?? together?.says;
    const join = wires.some((w) => ends(w).some(plugs)) ? " Push in the plugs shown." : "";
    const said = own ?? body.instruction;
    const first = made.before?.[item.id];
    if (first) {
      const { slug, ...rest } = first;
      step(slug, rest);
    }
    step(item.id, {
      ...body,
      ...(made.needs?.[item.id] && { tools: made.needs[item.id] }),
      instruction: said.length + join.length <= 240 ? said + join : said,
      pieces: taken.map((i) => i.id),
      wires: wires.map(wireId),
    });
  }
  const sketch = recipe("sketch");
  step("sketch", { ...sketch, instruction: made.upload ?? sketch.instruction, action: { do: "plug", into: "board" } });
  step("use", recipe("test", { use: made.use ?? "" }));
  const finish = recipe("finish", { part: made.name.toLowerCase() });
  step("finish", { ...finish, instruction: made.finish ?? finish.instruction, pieces: [], computer: [] });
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
    return out;
  };

  put("openform.json", { schema_version: 4, id: made.key, name: made.name, created_at: AT, up: [0, 0, 1] });
  put("brief.md", `${made.brief}\n`);
  if (made.app || made.page) {
    const page = readFileSync(join(ROOT, "packages/cad/examples/app.html"), "utf8");
    const buttons = (made.app ?? []).map(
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
    put("app/index.html", made.page ? readFileSync(join(ROOT, made.page), "utf8") : filled);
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
  const pla = JSON.parse(readFileSync(join(ROOT, "crates/core/src/example/desk-arm/materials/pla.json"), "utf8"));
  put("materials/pla.json", pla);

  const chassis = made.chassis ? [{ id: "chassis", ...made.chassis }] : [];
  for (const { id, name, code } of [...chassis, ...(made.custom ?? [])]) {
    const { geometry, view } = await shape(id, name, code);
    const settings = { ...DEFAULT_PRINT, ...made.print?.[id] };
    const printed = {
      from: "calculated" as const,
      material_id: "pla",
      process: { process: "printed" as const, settings },
      geometry,
    };
    const { part } = await client.run({ job: "weigh", mesh: view, settings, material: pla, date: DATE });
    const project = { materials: [pla] } as unknown as Project;
    const made_for = madeFor(project, { ...printed, masses: [] }, true);
    put(`parts/${id}.json`, {
      id,
      name,
      count: 1,
      mass: { ...printed, masses: [{ mass: part, made_for }] },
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
    const own = made.own?.[entry];
    if (!part && own) {
      part = id;
      parts.set(entry, part);
      put(`parts/${part}.json`, { ...own.record, id: part });
      await shape(part, name, own.shape);
    }
    if (!part) {
      const found = known(entry);
      if (!found?.shape) throw new Error(`no shape for ${entry}`);
      const count = made.pieces.filter((p) => p[1] === entry).length;
      part = count > 1 ? (id.split("-")[0] as string) : id;
      parts.set(entry, part);
      const record = recordOf(found, part, count > 1 ? found.name : name, count);
      for (const pin of record.pins) {
        const at_mm = (made.places[id] ?? made.places[part])?.[pin.id];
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
  if (made.wires.length) routeWires(folder, made.routed === false);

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
      for (const made of [
        cat,
        car,
        lamp,
        rocket,
        flower,
        robotArm,
        everyPart,
        deskRobot,
        calculator,
        drawingRobot,
      ].filter((m) => !process.env.ONLY || m.key === process.env.ONLY))
        await write(made, client);
    } finally {
      client.close();
    }
  },
  600_000,
);
