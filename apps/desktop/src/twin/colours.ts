import type { MaterialFamily, Part, Project } from "@openform/contracts";
import { entryOf } from "@openform/library";

/** Near what each kind of material looks like. Told apart in words too, in the list. */
const COLOURS: Record<MaterialFamily, number | undefined> = {
  metal: 0xb4bcc6,
  wood: 0xb98a5a,
  masonry: 0xa9745f,
  glass: 0x9fd4dc,
  plastic: 0x5b8fd6,
  rubber: 0x4d5258,
  filament: 0xe0a23a,
  resin: 0x8d6cc4,
  other: undefined,
};

/** Undefined for a bought part, and for one whose material the project does not hold. */
export function colourOf(project: Project, part: Part): number | undefined {
  const { mass } = part;
  if (mass.from !== "calculated") return undefined;
  const material = project.materials.find((m) => m.id === mass.material_id);
  return material && COLOURS[material.family];
}

/** The colour words a part's settings can use, as the thing looks. */
const WORDS: Record<string, number> = {
  red: 0xd62f2f,
  green: 0x1f9d55,
  blue: 0x2563c9,
  yellow: 0xf2c716,
  white: 0xf4f5f8,
  orange: 0xee7a14,
};
/** A wire's colour word as the thing looks, or grey for one openform does not know. */
export const wireColour = (word = "") =>
  ({ ...WORDS, black: 0x2b2d33, brown: 0x8a5a32 })[word.toLowerCase()] ?? 0x8a919c;

/** Known parts, as they look on the desk. */
const KNOWN_PARTS: Record<string, number> = {
  "arduino-uno-r3": 0x00878f,
  "arduino-nano": 0x00878f,
  "arduino-mega-2560": 0x00878f,
  "esp32-s3-devkitc-1": 0x2b2d33,
  "esp32-c3-devkitm-1": 0x2b2d33,
  "raspberry-pi-pico": 0x1f7a3a,
  "push-button": 0x33363d,
  resistor: 0xd8bd8a,
  "servo-sg90": 0x2563c9,
};

/** The colour the real thing is, where the records say or it is a known part. For the assembly guide. */
export function realColourOf(project: Project, part: Part): number | undefined {
  const setting = part.settings.colour;
  const word = setting?.kind === "word" ? setting.value.toLowerCase() : "";
  if (Object.hasOwn(WORDS, word)) return WORDS[word];
  const id = entryOf(part)?.id ?? "";
  return Object.hasOwn(KNOWN_PARTS, id) ? KNOWN_PARTS[id] : colourOf(project, part);
}
