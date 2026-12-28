// Which parts have a drawing, and how large it stands in the picture of the wiring.
import type { Part } from "@openform/contracts";
import { entryOf } from "@openform/library";

export type Drawn =
  "uno" | "esp32-s3" | "servo" | "resistor" | "led" | "button" | "keyswitch" | "knob" | "endless" | "oled" | "lcd";

export interface Look {
  drawn: Drawn;
  width: number;
  height: number;
}

const sized = (drawn: Drawn, width: number, height: number): Look => ({ drawn, width, height });

/** By what the part does in a run, so that a board with only some of its pins written down has one too. */
const BY_MODEL: Record<string, Look> = {
  "uno-r3": sized("uno", 130, 96),
  "esp32-s3": sized("esp32-s3", 130, 58),
  servo: sized("servo", 84, 59),
  resistor: sized("resistor", 78, 15),
  "push-button": sized("button", 60, 40),
  "key-switch": sized("keyswitch", 40, 40),
  dial: sized("knob", 40, 40),
  "rotary-encoder": sized("endless", 66, 40),
  ssd1306: sized("oled", 54, 42),
  "character-screen": sized("lcd", 93, 42),
};

export function lookOf(part: Part): Look | undefined {
  // A light can have any colour. Only the known one is certainly red.
  if (part.twin_model === "light") return entryOf(part)?.id === "led-red-5mm" ? sized("led", 36, 40) : undefined;
  // An agent can write any word there, "constructor" too.
  const model = part.twin_model ?? "";
  return Object.hasOwn(BY_MODEL, model) ? BY_MODEL[model] : undefined;
}

const DIGITS = ["#111", "#8f4814", "#fb0000", "#fc9700", "#fcf800", "#00b800", "#0000ff", "#a803d6", "#8c8c8c", "#fff"];
const GOLD = "#f1d863";
const SILVER = "#c0c0c0";

/**
 * The four bands of a resistor, as fills. A band is left unpainted where four
 * bands cannot say the value, or the records give none.
 */
export function bandsOf(part: Part): [string, string, string, string] {
  const none = "none";
  const setting = part.settings.resistance;
  const value = setting?.kind === "measured" ? setting.value : undefined;
  if (value?.state !== "known" || !(value.number > 0)) return [none, none, none, none];
  const tolerance = value.range ? Math.round(((value.range.high - value.number) / value.number) * 100) : undefined;
  const last = tolerance === 1 ? (DIGITS[1] as string) : tolerance === 5 ? GOLD : tolerance === 10 ? SILVER : none;
  const power = Math.floor(Math.log10(value.number)) - 1;
  const two = Math.round(value.number / 10 ** power);
  const times = power === -1 ? GOLD : power === -2 ? SILVER : DIGITS[power];
  if (!times || Math.abs(two * 10 ** power - value.number) > value.number * 1e-9) return [none, none, none, last];
  return [DIGITS[Math.floor(two / 10)] as string, DIGITS[two % 10] as string, times, last];
}
