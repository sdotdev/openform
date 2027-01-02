import type { Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";

const NAMED = /^(camera|webcam)\b|\b(camera|webcam)$/i;
const HOLDS = /mount|holder|cover|case|bracket|cable|board/i;

/**
 * Where the product's camera looks, in degrees: left of ahead, and up. Nothing for a
 * product without one. shortcut: the lens is taken to face the part's own +z, as the
 * library's camera is drawn; ask the part once one says otherwise.
 */
export function cameraAim(project: Project, places?: Frame["places"]) {
  // The library's camera by what it is, as its name says "board". One made for the product by its name.
  const sold = new Set(
    project.parts
      .filter((p) => p.settings.library?.kind === "word" && p.settings.library.value.startsWith("camera-"))
      .map((p) => p.id),
  );
  const camera = project.instances.find((i) => sold.has(i.part_id) || (NAMED.test(i.name) && !HOLDS.test(i.name)));
  if (!camera) return;
  const turn = places?.[camera.id]?.turn ?? (camera.place.state === "known" ? camera.place.turn : undefined);
  if (!turn) return;
  const [x, y, z, w] = turn;
  const degrees = 180 / Math.PI;
  return {
    yaw: Math.atan2(2 * (y * z - w * x), 2 * (x * z + w * y)) * degrees,
    pitch: Math.asin(Math.max(-1, Math.min(1, 1 - 2 * (x * x + y * y)))) * degrees,
  };
}
