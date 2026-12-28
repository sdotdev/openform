import { readFileSync } from "node:fs";
import type { Part, PinRole, Project, Wire } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { checkWires } from "@openform/twin";
import { describe, expect, test } from "vitest";
import { broughtBy, endsOf, refused } from "./Change";
import { KNOWN, looksOf } from "./colours";
import { drawWiring, type Picture, short } from "./layout";
import { bandsOf } from "./looks";
import { netsOf, notWired, pinKey } from "./nets";

const [model] = example.parts.filter((p) => p.pins.length > 0) as [Part];
const [placed] = example.instances as [Project["instances"][number]];
/** A product of bare pieces, as "uno: gnd=ground 5v=source" and "uno.gnd-lamp.minus". */
function product(pieces: string[], wires: string[], joined: Record<string, string[][]> = {}): Project {
  const all = pieces.map((text) => {
    const [id = "", rest = ""] = text.split(": ");
    const pins = rest.split(" ").map((pin) => {
      const [name = "", role = "passive"] = pin.split("=");
      return { ...(model.pins[0] as Part["pins"][number]), id: name, label: name.toUpperCase(), role: role as PinRole };
    });
    return { id, pins };
  });
  const at = (text: string) => {
    const [instance_id = "", pin_id = ""] = text.split(".");
    return { instance_id, pin_id };
  };
  return {
    ...example,
    parts: all.map(({ id, pins }) => ({
      ...model,
      id,
      name: id,
      pins,
      joined_pins: joined[id] ?? [],
      shared_limits: [],
    })),
    instances: all.map(({ id }) => ({ ...placed, id, part_id: id, name: id })),
    wires: wires.map((text, n): Wire => {
      const [from = "", to = ""] = text.split("-");
      return { id: `w${n}`, from: at(from), to: at(to) };
    }),
  };
}
const words = (project: Project) =>
  netsOf(project).map((n) => `${n.name}: ${n.pins.map((p) => `${p.piece.id}.${p.pin.id}`).join(" ")}`);

describe("what the wires join", () => {
  test("in the example, supplies come first", () => {
    const nets = netsOf(example);
    expect(nets.map((n) => n.name)).toMatchInlineSnapshot(`
      [
        "Uno GND",
        "Uno 5V",
        "Light Long leg",
        "Uno ~9",
        "Uno 2",
        "Uno 13",
      ]
    `);
    // Every wire is in one net, with both of its ends.
    expect(
      nets
        .flatMap((n) => n.wires)
        .map((w) => w.id)
        .sort(),
    ).toEqual(example.wires.map((w) => w.id).sort());
    for (const net of nets)
      for (const wire of net.wires)
        for (const end of [wire.from, wire.to]) expect(net.pins.map((p) => pinKey(p.at))).toContain(pinKey(end));
  });

  test("goes on through wires, and through pins that are one inside a part", () => {
    const pieces = ["uno: g1=ground g2=ground 5v=source d1=input_or_output", "lamp: plus minus", "fan: minus plus"];
    const wires = ["uno.g1-lamp.minus", "uno.g2-fan.minus", "lamp.plus-uno.d1"];
    expect(words(product(pieces, wires))).toEqual([
      "uno G1: uno.g1 lamp.minus",
      "uno G2: uno.g2 fan.minus",
      "uno D1: uno.d1 lamp.plus",
    ]);
    const joined = product(pieces, wires, { uno: [["g1", "g2"]] });
    expect(words(joined)).toEqual(["uno G1: uno.g1 uno.g2 lamp.minus fan.minus", "uno D1: uno.d1 lamp.plus"]);
    expect(netsOf(joined)[0]?.wires).toHaveLength(2);
  });

  test("a pin that is only joined inside its part is marked, and a net without a wire is none", () => {
    const project = product(["uno: g1=ground g2=ground", "lamp: minus"], ["uno.g1-lamp.minus"], {
      uno: [["g1", "g2"]],
    });
    expect(netsOf(project)[0]?.pins.map((p) => [p.pin.id, p.inside])).toEqual([
      ["g1", false],
      ["g2", true],
      ["minus", false],
    ]);
    expect(netsOf({ ...project, wires: [] })).toEqual([]);
  });

  test("two nets never have the same name", () => {
    const project = product(["a: x y z", "b: x y z"], ["a.x-b.x", "a.y-b.y", "a.z-b.z"]);
    for (const part of project.parts) for (const pin of part.pins) pin.label = "GND";
    expect(netsOf(project).map((n) => n.name)).toEqual(["a GND", "a GND (2)", "a GND (3)"]);
  });

  test("a supply on the ground is both, so that the list can say so", () => {
    const [net] = netsOf(product(["uno: g=ground v=source"], ["uno.g-uno.v"]));
    expect(net).toMatchObject({ ground: true, source: true });
  });

  test("pieces with pins and no wire are named, and those without pins are not", () => {
    expect(notWired(example).map((i) => i.name)).toEqual([]);
    expect(notWired({ ...example, wires: [] }).length).toBeGreaterThan(3);
    const parts = notWired({ ...example, wires: [] }).map((i) => i.part_id);
    expect(parts).not.toContain("base");
  });
});

/** Every fault that would make the picture say something else than the records. */
function faults({ pieces, wires, width, height }: Picture): string[] {
  const found: string[] = [];
  const pins = new Map(pieces.flatMap((b) => b.pins.map((p) => [pinKey({ instance_id: b.id, pin_id: p.id }), p])));
  const lines = wires.flatMap(({ wire, points }) =>
    points.slice(1).map((to, n) => ({ wire, from: points[n] as [number, number], to })),
  );
  for (const { wire, points } of wires) {
    for (const [end, point] of [
      [wire.from, points[0]],
      [wire.to, points.at(-1)],
    ] as const) {
      const pin = pins.get(pinKey(end));
      if (pin?.x !== point?.[0] || pin?.y !== point?.[1]) found.push(`${wire.id} does not end at its pin`);
    }
  }
  for (const { wire, from, to } of lines) {
    if (from[0] !== to[0] && from[1] !== to[1]) found.push(`${wire.id} is not straight`);
    const [x1, x2] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])];
    const [y1, y2] = [Math.min(from[1], to[1]), Math.max(from[1], to[1])];
    if (x1 < 0 || y1 < 0 || x2 > width || y2 > height) found.push(`${wire.id} leaves the picture`);
    for (const b of pieces)
      if (x1 < b.x + b.width && x2 > b.x && y1 < b.y + b.height && y2 > b.y)
        found.push(`${wire.id} goes through ${b.id}`);
  }
  // Two wires that lie on each other look like one, unless they are at the same pin.
  for (const [n, a] of lines.entries()) {
    for (const b of lines.slice(n + 1)) {
      if (a.wire === b.wire) continue;
      const ends = [a.wire.from, a.wire.to].map(pinKey);
      if ([b.wire.from, b.wire.to].some((end) => ends.includes(pinKey(end)))) continue;
      for (const [i, k] of [
        [0, 1],
        [1, 0],
      ] as const) {
        if (new Set([a.from[i], a.to[i], b.from[i], b.to[i]]).size !== 1) continue;
        const over =
          Math.min(Math.max(a.from[k], a.to[k]), Math.max(b.from[k], b.to[k])) -
          Math.max(Math.min(a.from[k], a.to[k]), Math.min(b.from[k], b.to[k]));
        if (over >= 0) found.push(`${a.wire.id} lies on ${b.wire.id}`);
      }
    }
  }
  for (const [n, a] of pieces.entries())
    for (const b of pieces.slice(n + 1))
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
        found.push(`${a.id} covers ${b.id}`);
  return found;
}

describe("the picture", () => {
  test("of the example has every wire and every wired piece, and the board in the middle", () => {
    const picture = drawWiring(example);
    expect(faults(picture)).toEqual([]);
    expect(picture.wires.map((w) => w.id)).toEqual(example.wires.map((w) => w.id));
    expect(picture.pieces.map((p) => p.name)).toMatchInlineSnapshot(`
      [
        "Button",
        "Shoulder servo",
        "Uno",
        "Resistor",
        "Light",
      ]
    `);
    const board = picture.pieces.find((p) => p.id === "board");
    // Parts stand on both sides of the board.
    const sides = picture.pieces.filter((p) => p.id !== "board").map((p) => Math.sign(p.x - (board?.x ?? 0)));
    expect(new Set(sides)).toEqual(new Set([-1, 1]));
    expect(drawWiring(example)).toEqual(picture);
  });

  test("of any wiring says what the records say", () => {
    // Made up from numbers that are the same each time.
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let round = 0; round < 300; round++) {
      const count = 1 + next(9);
      const pins = Array.from({ length: count }, () => 1 + next(8));
      const pieces = pins.map((n, i) => `p${i}: ${Array.from({ length: n }, (_, k) => `x${k}`).join(" ")}`);
      const wires = Array.from({ length: next(20) }, () => {
        const end = () => {
          const piece = next(count);
          return `p${piece}.x${next(pins[piece] as number)}`;
        };
        return [end(), end()];
      }).filter(([a, b]) => a !== b);
      const project = product(
        pieces,
        wires.map((w) => w.join("-")),
      );
      const picture = drawWiring(project);
      expect(faults(picture), JSON.stringify([pieces, wires])).toEqual([]);
      const whole = drawWiring(project, true);
      expect(faults(whole), JSON.stringify([pieces, wires])).toEqual([]);
      expect(whole.pieces.flatMap((b) => b.pins).length).toBe(pins.reduce((a, b) => a + b, 0));
      const drawn = new Set(picture.pieces.map((p) => p.id));
      expect(drawn.size + notWired(project).length).toBe(count);
    }
  });

  test("can have every pin, to join one to another", () => {
    const every = example.instances.flatMap((i) =>
      (example.parts.find((p) => p.id === i.part_id)?.pins ?? []).map((p) =>
        pinKey({ instance_id: i.id, pin_id: p.id }),
      ),
    );
    for (const wires of [example.wires, example.wires.slice(0, 1), []]) {
      const picture = drawWiring({ ...example, wires }, true);
      expect(faults(picture)).toEqual([]);
      const drawn = picture.pieces.flatMap((b) => b.pins.map((p) => pinKey({ instance_id: b.id, pin_id: p.id })));
      expect(drawn.sort()).toEqual([...every].sort());
      expect(picture.pieces.every((b) => b.spare === 0)).toBe(true);
    }
    // On each side of a piece, those with a wire are above the others.
    const wired = new Set(example.wires.flatMap((w) => [pinKey(w.from), pinKey(w.to)]));
    for (const piece of drawWiring(example, true).pieces)
      for (const side of ["left", "right"]) {
        const has = piece.pins
          .filter((p) => p.side === side)
          .map((p) => wired.has(pinKey({ instance_id: piece.id, pin_id: p.id })));
        expect(has).toEqual([...has].sort((a, b) => Number(b) - Number(a)));
      }
  });

  test("of nothing is empty", () => {
    expect(drawWiring({ ...example, wires: [] })).toEqual({ width: 0, height: 0, pieces: [], wires: [] });
  });

  test("shortens a long name by whole characters", () => {
    expect(short("🙂".repeat(30))).toBe(`${"🙂".repeat(23)}…`);
    expect(short("Uno")).toBe("Uno");
  });
});

describe("a new wire", () => {
  const at = (instance_id: string, pin_id: string) => ({ instance_id, pin_id });

  test("needs two pins that are there", () => {
    const draft = { from: pinKey(at("board", "a4")), to: pinKey(at("button", "a2")), colour: "" };
    expect(endsOf(example, draft)).toEqual([at("board", "a4"), at("button", "a2")]);
    expect(endsOf(example, { ...draft, to: "" })).toBeUndefined();
    expect(endsOf(example, { ...draft, to: pinKey(at("gone", "a2")) })).toBeUndefined();
  });

  test("goes between two different pins, once", () => {
    expect(refused(example, [at("board", "a4"), at("board", "a4")])).toMatch(/two different pins/);
    const [{ from, to }] = example.wires as [Wire];
    expect(refused(example, [from, to])).toMatch(/already/);
    expect(refused(example, [to, from])).toMatch(/already/);
    expect(refused(example, [at("board", "a4"), at("button", "a2")])).toBeUndefined();
  });

  test("is checked before it is there, and only what is new is said", () => {
    const { problems } = checkWires(example);
    expect(problems).toHaveLength(1);
    expect(broughtBy(example, { from: at("board", "5v"), to: at("board", "gnd-1") }, problems)).toContainEqual(
      expect.stringMatching(/This is a short circuit/),
    );
    expect(broughtBy(example, { from: at("board", "a4"), to: at("button", "b2") }, problems)).toEqual([]);
  });
});

describe("the colours", () => {
  let id = 0;
  const net = (colours: (string | undefined)[], over: { ground?: boolean; source?: boolean } = {}) => ({
    id: `n${id++}`,
    name: "",
    ground: false,
    source: false,
    pins: [],
    wires: colours.map((colour): Wire => {
      const at = { instance_id: "a", pin_id: "b" };
      return { id: `w${id++}`, from: at, to: at, ...(colour !== undefined && { colour }) };
    }),
    ...over,
  });
  const words = (nets: ReturnType<typeof net>[]) => [...looksOf(nets).values()].map((l) => l.words);

  test("a wire has the colour of its record, and its line is whole", () => {
    const looks = [...looksOf([net(["black", "Brown", " gray "], { ground: true })]).values()];
    expect(looks).toEqual([
      { colour: "black", words: "black" },
      { colour: "brown", words: "Brown" },
      { colour: "grey", words: "gray" },
    ]);
  });

  test("one without a colour gets a broken line, the same in its whole net", () => {
    expect(words([net([undefined, "red", undefined])])).toEqual(["blue, dashed", "red", "blue, dashed"]);
    expect(words([net(["striped"])])).toEqual(["striped, drawn blue, dashed"]);
    expect(words([net(["constructor"])])).toEqual(["constructor, drawn blue, dashed"]);
    // A net that needs none does not use one up.
    expect(words([net(["red"]), net([undefined])])).toEqual(["red", "blue, dashed"]);
  });

  test("two grounds, a supply and 18 other nets all look different", () => {
    const some = (n: number, over = {}) => Array.from({ length: n }, () => net([undefined], over));
    const looks = [...looksOf([...some(2, { ground: true }), ...some(1, { source: true }), ...some(18)]).values()];
    expect(looks.slice(0, 4).map((l) => l.words)).toEqual([
      "grey, dashed",
      "grey, dotted",
      "red, dashed",
      "blue, dashed",
    ]);
    expect(new Set(looks.map((l) => l.words)).size).toBe(21);
    expect(new Set(looks.map((l) => `${l.colour} ${l.dash}`)).size).toBe(21);
  });

  const read = (path: string, selector: string) => {
    const css = readFileSync(new URL(path, import.meta.url), "utf8");
    const block = css.slice(css.indexOf(`${selector} {`)).split("}")[0] ?? "";
    return new Map([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2] as string]));
  };
  const light = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
      const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  test.each([":root", ".dark"])("each can be seen on the panel (%s)", (selector) => {
    const wires = read("./colours.css", selector);
    const card = light(read("../../../../packages/ui/src/tokens.css", selector).get("card") as string);
    for (const colour of Object.values(KNOWN)) {
      const own = light(wires.get(`wire-${colour}`) as string);
      const ratio = (Math.max(own, card) + 0.05) / (Math.min(own, card) + 0.05);
      expect(ratio, colour).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the drawings of parts", () => {
  const resistor = example.parts.find((p) => p.id === "resistor") as Part;
  const of = (number: number, high = number * 1.05): Part => ({
    ...resistor,
    settings: {
      resistance: {
        kind: "measured",
        value: {
          state: "known",
          number,
          unit: "ohm",
          range: { low: number * 0.95, high },
          evidence: { supplied_by: "openform", obtained: "calculated", date: "" },
        },
      },
    },
  });

  test("a resistor has the bands of its value, and none that four bands cannot say", () => {
    expect(bandsOf(of(220))).toEqual(["#fb0000", "#fb0000", "#8f4814", "#f1d863"]);
    expect(bandsOf(of(4700))).toEqual(["#fcf800", "#a803d6", "#fb0000", "#f1d863"]);
    expect(bandsOf(of(1))).toEqual(["#8f4814", "#111", "#f1d863", "#f1d863"]);
    expect(bandsOf(of(4990, 5039.9))).toEqual(["none", "none", "none", "#8f4814"]);
    expect(bandsOf({ ...resistor, settings: {} })).toEqual(["none", "none", "none", "none"]);
  });

  test("a drawing stands beside the pin names, and a part without one is a box as before", () => {
    // The second has the light only on the resistor, which then has pins on both of its sides.
    const chain = { ...example, wires: example.wires.filter((w) => !JSON.stringify(w).includes('"minus"')) };
    const pieces = [example, chain].flatMap((p) => drawWiring(p).pieces);
    expect(pieces.some((p) => new Set(p.pins.map((pin) => pin.side)).size === 2)).toBe(true);
    for (const piece of pieces) {
      expect(piece.look).toBeDefined();
      const look = piece.look as NonNullable<typeof piece.look>;
      expect(look.y).toBeGreaterThanOrEqual(piece.y + 24);
      expect(look.y + look.height).toBeLessThanOrEqual(piece.y + piece.height);
      // A name starts 12 in from its pin, at 7.5 for each letter, and the drawing keeps clear of it.
      for (const pin of piece.pins) {
        const end = 12 + [...pin.label].length * 7.5;
        if (pin.side === "left") expect(look.x).toBeGreaterThanOrEqual(pin.x + end);
        else expect(look.x + look.width).toBeLessThanOrEqual(pin.x - end);
      }
      expect(look.x).toBeGreaterThanOrEqual(piece.x);
      expect(look.x + look.width).toBeLessThanOrEqual(piece.x + piece.width);
    }
    const unknown = { ...example, parts: example.parts.map((p) => ({ ...p, twin_model: "custom" })) };
    expect(drawWiring(unknown).pieces.every((p) => !p.look)).toBe(true);
    for (const twin_model of ["constructor", "toString", "__proto__"]) {
      const odd = drawWiring({ ...example, parts: example.parts.map((p) => ({ ...p, twin_model })) });
      expect(odd.pieces.every((p) => !p.look)).toBe(true);
      expect(Number.isFinite(odd.width + odd.height)).toBe(true);
    }
  });
});
