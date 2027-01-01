import type { Reading } from "@openform/twin";

/** One line on what a part is doing. */
export function readingText(reading: Reading): string {
  switch (reading.kind) {
    case "switch":
      return reading.closed ? "Pressed" : "Not pressed";
    case "power":
      return reading.closed ? "On" : "Off";
    case "obstacle":
      return reading.closed ? "Something ahead" : "Nothing ahead";
    case "light":
      if (reading.lit === "no") return "Off";
      if (reading.lit === "unknown") return "Not known whether it is lit";
      return reading.share && reading.share < 0.99
        ? `Lit, dimmed to ${Math.max(1, Math.round(reading.share * 100))}%`
        : "Lit";
    case "transistor":
      return reading.on ? "On" : "Off";
    case "resistor":
      return reading.amps === undefined ? "Current not known" : `${(reading.amps * 1000).toFixed(1)} mA`;
    case "dial":
      return `Turned ${Math.round(reading.share * 100)}%`;
    case "sensor":
      return `Senses ${Math.round(reading.share * 100)}%`;
    case "joystick":
      return `Across ${Math.round(reading.x * 100)}%, up ${Math.round(reading.y * 100)}%${reading.pressed ? ", and pressed" : ""}`;
    case "endless_knob":
      return `Turned ${Math.round(reading.turns * 360)}° clockwise${reading.pressed ? ", and pressed" : ""}`;
    case "servo":
      return `At ${reading.position.toFixed(1)}°${reading.signal === "present" ? "" : `, signal ${reading.signal}`}`;
    case "motor":
      return `At ${reading.position.toFixed(1)}`;
    case "driver":
      return [reading.output, reading.second]
        .flatMap((o) => (o ? [o === "unknown" ? "Output not known" : `Output ${o}`] : []))
        .join(", ");
    case "distance":
      return `Something ${Math.round(reading.cm)} cm away`;
    case "text":
      return reading.text || "Nothing to show";
    case "sound":
      return reading.hz ? `Sounding at ${reading.hz} Hz` : "Quiet";
    case "characters":
      return reading.on ? reading.rows.join(" / ") : "Screen off";
    case "pixels":
    case "colours":
      return reading.on ? `Screen on, ${reading.width} × ${reading.height}` : "Screen off";
    default:
      return "openform cannot show this reading yet";
  }
}
