// Parts that openform knows, complete enough to be wired, drawn and run.
import type { Evidence, Part, Quantity } from "@openform/contracts";
import { boards } from "./boards.ts";
import { car } from "./car.ts";
import { hardware } from "./hardware.ts";
import { kit } from "./kit.ts";
import { evidence, type Kind, type Known, type Source } from "./known.ts";
import { chosenFrom, parts } from "./parts.ts";
import { robot } from "./robot.ts";

export type { Choice, Kind, Known, Source } from "./known.ts";

// Bodies of one part that share room give it no weight and no contact, so each gives way to those listed after it.
const APART = `
function main(cad) {
  const bodies = draw(cad);
  return bodies.map((body, n) => ({
    ...body,
    shape: bodies.slice(n + 1).reduce((left, later) => left.cut(later.shape.clone()), body.shape),
  }));
}
`;
const apart = (k: Known): Known =>
  k.shape.includes("colour") && !k.shape.includes("function draw(")
    ? { ...k, shape: k.shape.replace("function main(cad) {", "function draw(cad) {") + APART }
    : k;

/** In the order in which they are shown. */
export const LIBRARY: readonly Known[] = [...boards, ...parts, ...robot, ...kit, ...car, ...hardware].map(apart);

export const KINDS: Record<Kind, string> = {
  board: "Boards",
  input: "To press and turn",
  output: "Lights",
  screen: "Screens",
  motor: "Motors",
  basic: "Basic parts",
  hardware: "Screws and nuts",
};

export const known = (id: string): Known | undefined => LIBRARY.find((k) => k.id === id);

/** Every word that is typed has to be found, in any order. */
export function find(text: string): Known[] {
  const asked = text.toLowerCase().split(/\s+/).filter(Boolean);
  return LIBRARY.filter((k) => {
    const all = [k.name, k.product, KINDS[k.kind], ...k.words].join(" ").toLowerCase();
    return asked.every((word) => all.includes(word));
  });
}

/** What is wrong with a chosen figure, in words for whoever chose it. */
export function wrongChoice(entry: Known, chosen: Record<string, number>): string | undefined {
  for (const [setting, value] of Object.entries(chosen)) {
    const choice = entry.choices.find((c) => c.setting === setting);
    if (!choice) {
      const all = entry.choices.map((c) => `"${c.setting}"`).join(", ");
      return `${entry.name} has no figure called "${setting}" to choose. ${all ? `It has ${all}.` : "It has none."}`;
    }
    if (!(value >= choice.least && value <= choice.most)) {
      return `${choice.label} must be between ${choice.least} and ${choice.most} ${unitOf(choice.unit)}.`;
    }
  }
  return undefined;
}

/** What a part is called with its chosen figures, such as "Resistor 4.7 kΩ". */
export function nameFor({ name, choices }: Known, chosen: Record<string, number> = {}): string {
  const figures = choices.map(({ setting, unit, usual }) => {
    const number = chosen[setting] ?? usual;
    const [by, letter] = number >= 1e6 ? [1e6, "M"] : number >= 1e3 ? [1e3, "k"] : [1, ""];
    return `${Number((number / by).toPrecision(4))} ${letter}${unitOf(unit)}`;
  });
  return [name, ...figures].join(" ");
}

export const unitOf = (unit: string) => (unit === "ohm" ? "Ω" : unit);

/** The record of a part, ready to be saved. What is not chosen gets its usual figure. */
export function recordOf(entry: Known, id: string, name: string, count = 1, chosen: Record<string, number> = {}): Part {
  const wrong = wrongChoice(entry, chosen);
  if (wrong) throw new Error(wrong);
  const figures = structuredClone(entry.figures);
  for (const { setting, usual, unit } of entry.choices) {
    const number = chosen[setting] ?? usual;
    const from = chosenFrom(entry.id);
    if (from) figures.settings[setting] = { kind: "measured", value: { state: "known", number, unit, evidence: from } };
  }
  return { id, name, count, ...figures };
}

/** The entry that a part was made from, by what does not change when it is renamed, weighed or counted. */
export function entryOf(part: Part): Known | undefined {
  const pins = ({ pins }: { pins: Part["pins"] }) =>
    pins
      .map((p) => p.id)
      .sort()
      .join(" ");
  // Hardware has no simulation and no pins, so only the word in its settings tells it from a print.
  // Two parts that are alike to a board, such as two servos, say which they are.
  const { hardware, library } = part.settings;
  const named = hardware ?? library;
  if (named?.kind === "word") return known(named.value);
  // With no pins and no simulation there is nothing to match on: any other such entry would do.
  if (part.pins.length === 0 && !part.twin_model) return undefined;
  return LIBRARY.find(
    ({ kind, figures }) =>
      kind !== "hardware" && figures.twin_model === part.twin_model && pins(figures) === pins(part),
  );
}

/** All documents that an entry's figures are from, each once. */
export function sourcesOf(entry: Known): Source[] {
  const found = new Map<string, Source>();
  const add = ({ source, supplied_by, obtained, licence }: Evidence) => {
    if (source && supplied_by !== "openform") {
      found.set(source, { source, supplied_by, obtained, ...(licence !== undefined && { licence }) });
    }
  };
  const look = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    if ((value as Quantity).state === "known") add((value as Quantity & { state: "known" }).evidence);
    else for (const one of Object.values(value)) look(one);
  };
  look(recordOf(entry, "part", entry.name));
  for (const from of entry.sizes.from) add(evidence(from));
  return [...found.values()];
}

/** "d0 to d13" for d0, d1 and so on, as a list of 60 pins costs an agent much to read. */
function short(pins: string[]): string {
  const runs: string[][] = [];
  for (const pin of pins) {
    const last = runs.at(-1)?.at(-1);
    const [, name, n] = /^(.*?)(\d+)$/.exec(pin) ?? [];
    const follows = last !== undefined && name !== undefined && last === `${name}${Number(n) - 1}`;
    if (follows) runs.at(-1)?.push(pin);
    else runs.push([pin]);
  }
  return runs.flatMap((run) => (run.length > 2 ? [`${run[0]} to ${run.at(-1)}`] : run)).join(", ");
}
const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** What an agent needs to use and place these parts by their ids: one line for each, and one for all hardware. */
export function listForAgents(): string {
  const fasteners = `- ${hardware.map((e) => e.id).join(", ")}: screws, nuts, washers and heat-set inserts. A screw hangs below its zero point, the underside of its head; an insert below its top. Its hole: clearance 2.4, 2.9 and 3.4 mm for M2, M2.5 and M3, insert 3.2, 3.9 and 4 mm.`;
  const lines = LIBRARY.filter((e) => e.kind !== "hardware").map((entry) => {
    const { id, name, product, choices, notes, figures, box_mm } = entry;
    const joined = figures.joined_pins.map((group) => ` ${group.join(", ")} are joined inside.`).join("");
    const chosen = choices.map((c) => ` Choose "${c.setting}" in ${unitOf(c.unit)}, or it is ${c.usual}.`).join("");
    const pins = short(figures.pins.map((p) => p.id).sort(byNumber));
    const reach = ["x", "y", "z"].map((axis, n) => `${axis} ${box_mm.min[n]} to ${box_mm.max[n]}`).join(", ");
    return `- ${id}: ${name} (${product}). Reaches ${reach}. ${pins ? `Pins: ${pins}.` : ""}${joined}${chosen} ${notes.join(" ")}`;
  });
  return [...lines, fasteners].join("\n");
}
