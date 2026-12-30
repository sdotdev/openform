// Screws, nuts, washers and heat-set inserts, drawn plainly: no threads, so that a screw in its nut
// is not counted as two things in one place. Dimensions are those of bd_warehouse's tables.
import { evidence, type Known, type Source, weighs } from "./known.ts";

const table = (file: string, standard: string): Source => ({
  source: `${standard}, as tabled by bd_warehouse, https://github.com/gumyr/bd_warehouse/blob/main/src/bd_warehouse/data/${file}.csv`,
  supplied_by: "published_reference",
  obtained: "reference",
  licence: "Apache-2.0",
});
const SCREWS = table("socket_head_cap_parameters", "ISO 4762");
const NUTS = table("hex_nut_parameters", "ISO 4032");
const WASHERS = table("plain_washer_parameters", "ISO 7089");
const INSERTS = table("heatset_nut_parameters", "Ruthex inserts");

/** In kg per mm³. */
const STEEL = 7.85e-6;
const BRASS = 8.5e-6;
const ring = (outer: number, inner: number, height: number) => (Math.PI / 4) * (outer ** 2 - inner ** 2) * height;

function piece(
  id: string,
  name: string,
  product: string,
  about: string,
  from: Source,
  kg: number,
  box_mm: Known["box_mm"],
  shape: string,
  estimates: string,
  notes: string[],
): Known {
  return {
    id,
    name,
    kind: "hardware",
    about,
    words: ["screw", "bolt", "nut", "washer", "insert", "fastener", "hardware"].filter((w) => id.startsWith(w)),
    product,
    notes,
    choices: [],
    figures: {
      mass: weighs({
        state: "known",
        number: Number(kg.toPrecision(2)),
        unit: "kg",
        evidence: evidence({
          source: "Worked out by openform from the plain shape and the density of the metal.",
          supplied_by: "openform",
          obtained: "estimate",
        }),
      }),
      pins: [],
      joined_pins: [],
      shared_limits: [],
      settings: { bought: { kind: "yes", value: true }, hardware: { kind: "word", value: id } },
    },
    sizes: { from: [from], estimates },
    box_mm,
    shape,
  };
}

const around = (d: number, from: number, to: number): Known["box_mm"] => ({
  min: [-d / 2, -d / 2, from],
  max: [d / 2, d / 2, to],
});

/** The library's shapes have no sizes to change, so each length that is stocked is its own part.
 * name, thread, head width, head height, socket width, clearance hole. */
const screws = [
  ["M2", 2, 3.98, 2, 1.5, 2.4],
  ["M2.5", 2.5, 4.68, 2.5, 2, 2.9],
  ["M3", 3, 5.68, 3, 2.5, 3.4],
] as const;

const LENGTHS = { M2: [8], "M2.5": [8], M3: [8, 12, 16] };

const screw = ([m, d, head, high, socket, clearance]: (typeof screws)[number], length: number) =>
  piece(
    `screw-${m.toLowerCase().replace(".", "-")}x${length}`,
    `${m} × ${length} screw`,
    `ISO 4762 socket head cap screw, ${m} × ${length}`,
    "A screw with a round head that a hex key turns. It goes through one piece into a nut or an insert in the other.",
    SCREWS,
    (ring(d, 0, length) + ring(head, socket, high)) * STEEL,
    around(head, -length, high),
    `// An ${m} × ${length} socket head screw. The head sits on z = 0 and the screw points down. No thread is drawn.
function main(cad) {
  const head = cad.makeCylinder(${head / 2}, ${high});
  const socket = cad.drawPolysides(${(socket / Math.sqrt(3)).toFixed(3)}, 6).sketchOnPlane("XY", ${high / 2}).extrude(${high});
  return head.cut(socket).fuse(cad.makeCylinder(${d / 2}, ${length + 0.1}, [0, 0, -${length}]));
}`,
    "The depth of the hex hole, half the head.",
    [`Make the hole it goes through ${clearance} mm wide.`],
  );

/** name, thread, across the flats, height. */
const nuts = [
  ["M2", 2, 4, 1.6],
  ["M2.5", 2.5, 5, 2],
  ["M3", 3, 5.5, 2.4],
] as const;

const nut = ([m, d, flats, high]: (typeof nuts)[number]) =>
  piece(
    `nut-${m.toLowerCase().replace(".", "-")}`,
    `${m} nut`,
    `ISO 4032 hex nut, ${m}`,
    "A six-sided nut for a screw of the same size. A pocket of its shape in a print holds it still.",
    NUTS,
    (((Math.sqrt(3) / 2) * flats ** 2 - (Math.PI / 4) * d ** 2) * high) * STEEL,
    { min: [-flats / 2, -flats / Math.sqrt(3), 0], max: [flats / 2, flats / Math.sqrt(3), high] },
    `// An ${m} hex nut, lying on z = 0. No thread is drawn.
function main(cad) {
  const six = cad.drawPolysides(${(flats / Math.sqrt(3)).toFixed(3)}, 6).sketchOnPlane("XY").extrude(${high});
  return six.cut(cad.makeCylinder(${d / 2}, ${high + 2}, [0, 0, -1]));
}`,
    "None.",
    [`A pocket for it is ${flats + 0.2} mm across the flats.`],
  );

/** name, inner, outer, height. */
const washers = [
  ["M2", 2.2, 5, 0.35],
  ["M2.5", 2.7, 6, 0.55],
  ["M3", 3.2, 7, 0.55],
] as const;

const washer = ([m, inner, outer, high]: (typeof washers)[number]) =>
  piece(
    `washer-${m.toLowerCase().replace(".", "-")}`,
    `${m} washer`,
    `ISO 7089 plain washer, ${m}`,
    "A thin ring under a screw head or a nut. It spreads the load on a print.",
    WASHERS,
    ring(outer, inner, high) * STEEL,
    around(outer, 0, high),
    `// An ${m} washer, lying on z = 0.
function main(cad) {
  return cad.makeCylinder(${outer / 2}, ${high}).cut(cad.makeCylinder(${inner / 2}, ${high + 2}, [0, 0, -1]));
}`,
    "None.",
    [],
  );

/** name, thread, length, hole that it is pressed into, outer width, least wall around the hole. */
const inserts = [
  ["M2", 2, 4, 3.2, 3.6, 1.3],
  ["M2.5", 2.5, 5.7, 3.9, 4.6, 1.6],
  ["M3", 3, 5.7, 4, 4.6, 1.6],
] as const;

const insert = ([m, d, length, hole, outer, wall]: (typeof inserts)[number]) =>
  piece(
    `insert-${m.toLowerCase().replace(".", "-")}`,
    `${m} heat-set insert`,
    `Ruthex ${m} × ${length} mm brass insert`,
    "A brass thread that is pressed into a hole in a print with a soldering iron, so that a screw holds many times.",
    INSERTS,
    ring(hole, d, length) * BRASS,
    around(hole, -length, 0),
    `// An ${m} heat-set insert, its top at z = 0. It is drawn as wide as its hole (${hole} mm), not as its
// ${outer} mm knurls, because the print melts round those.
function main(cad) {
  return cad.makeCylinder(${hole / 2}, ${length}, [0, 0, -${length}]).cut(cad.makeCylinder(${d / 2}, ${length + 2}, [0, 0, -${length + 1}]));
}`,
    "The mass: the knurls are left out.",
    [`Its hole is ${hole} mm wide and at least ${length + 1} mm deep, with ${wall} mm of wall around it.`],
  );

export const hardware: readonly Known[] = [
  ...screws.flatMap((s) => LENGTHS[s[0]].map((length) => screw(s, length))),
  ...nuts.map(nut),
  ...washers.map(washer),
  ...inserts.map(insert),
];
