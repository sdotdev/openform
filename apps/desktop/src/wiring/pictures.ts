// The drawings of parts, as addresses that an `<image>` can show.
import type { Part } from "@openform/contracts";
import { bandsOf, type Drawn } from "./looks";
import button from "./pictures/button.svg?url";
import endless from "./pictures/endless.svg?url";
import esp32 from "./pictures/esp32-s3.svg?url";
import keyswitch from "./pictures/keyswitch.svg?url";
import knob from "./pictures/knob.svg?url";
import lcd from "./pictures/lcd.svg?url";
import led from "./pictures/led.svg?url";
import oled from "./pictures/oled.svg?url";
import resistor from "./pictures/resistor.svg?raw";
import servo from "./pictures/servo.svg?url";
import uno from "./pictures/uno.svg?url";

const FILES: Record<Exclude<Drawn, "resistor">, string> = {
  uno,
  "esp32-s3": esp32,
  servo,
  led,
  button,
  keyswitch,
  knob,
  endless,
  oled,
  lcd,
};

export function pictureOf(drawn: Drawn, part: Part): string {
  if (drawn !== "resistor") return FILES[drawn];
  const bands = bandsOf(part);
  const painted = resistor.replace(/\{\{([1-4])\}\}/g, (_, n: string) => bands[Number(n) - 1] as string);
  return `data:image/svg+xml,${encodeURIComponent(painted)}`;
}
