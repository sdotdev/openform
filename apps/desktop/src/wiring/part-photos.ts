// Pictures of the library's parts, drawn from their own 3D shapes by packages/library/tests/pictures.test.ts.
import type { Part, Pin } from "@openform/contracts";
import { entryOf } from "@openform/library";
import sizes from "./pictures/parts/sizes.json";

const FILES = import.meta.glob<string>("./pictures/parts/*.png", { eager: true, query: "?url", import: "default" });

export function photoOf(part: Part | undefined) {
  const id = part && entryOf(part)?.id;
  const size = id ? (sizes as Record<string, { yaw: number; tilt: number; box: number[] }>)[id] : undefined;
  const href = size && FILES[`./pictures/parts/${id}.png`];
<<<<<<< HEAD
  // The pins that the library gives no place to are the ends of loose leads, wherever a project put them.
  const leads =
    (part &&
      entryOf(part)
        ?.figures.pins.filter((p) => p.place.state !== "known")
=======
  // Pins that the library says are on a loose lead, wherever a project put them. A terminal that a
  // maker's drawing only leaves out is on the part, so a project's place for it counts.
  const leads =
    (part &&
      entryOf(part)
        ?.figures.pins.filter((p) => p.place.state !== "known" && p.place.reason.includes("loose lead"))
>>>>>>> origin/claude/project-thread-a9v3rz
        .map((p) => p.id)) ||
    [];
  if (!size || !href) return undefined;
  const [left, top, right, bottom] = size.box as [number, number, number, number];
  const [a, t] = [(size.yaw * Math.PI) / 180, (size.tilt * Math.PI) / 180];
  return {
    href,
    leads,
    left,
    top,
    width: right - left,
    height: bottom - top,
    /** Where a point of the part is seen in the picture, in its mm. */
    seen: ([x, y, z]: readonly [number, number, number]) => ({
      x: x * Math.cos(a) - y * Math.sin(a),
      y: -((x * Math.sin(a) + y * Math.cos(a)) * Math.cos(t) + z * Math.sin(t)),
    }),
  };
}

/** The room on a card of the wiring for one part with its pins. */
const ROOM = { x: 200, y: 150 };

/** Where the picture of a part goes on its card, and its pins on it. */
export function onPhoto(pins: readonly Pin[], photo: NonNullable<ReturnType<typeof photoOf>>) {
  const isLoose = (pin: Pin) => pin.place.state !== "known" || photo.leads.includes(pin.id);
  // A pin with no place of its own is the end of a loose lead: those stand in a row under the picture.
  const loose = pins.filter(isLoose);
  const room = loose.length ? ROOM.y - 40 : ROOM.y;
  const scale = Math.min(ROOM.x / photo.width, room / photo.height, 16);
  const [width, height] = [photo.width * scale, photo.height * scale];
  const top = -height / 2 - (loose.length ? 20 : 0);
  const gap = Math.min(44, ROOM.x / Math.max(1, loose.length - 1));
  return {
    image: { href: photo.href, x: -width / 2, y: top, width, height },
    pins: pins.map((pin) => {
      if (pin.place.state === "known" && !isLoose(pin)) {
        const seen = photo.seen(pin.place.at_mm);
        return {
          pin,
          lead: false,
          x: (seen.x - photo.left) * scale - width / 2,
          y: (seen.y - photo.top) * scale + top,
        };
      }
      return { pin, lead: true, x: (loose.indexOf(pin) - (loose.length - 1) / 2) * gap, y: top + height + 36 };
    }),
  };
}
