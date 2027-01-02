// Puts a project's pieces, wires and what a run does into a view. The model on
// screen and the product's cameras are drawn from the same.

import type { Project } from "@openform/contracts";
import { entryOf } from "@openform/library";
import { add, type Frame, litArea, type Solid, thrown, turnBy, wireWay } from "@openform/twin";
import { printable } from "../cad/fit";
import { colourOf, wireColour } from "./colours";
import { controlOf, workedBy } from "./hands";
import { picture } from "./Shown";
import type { Piece, Places, View } from "./scene";

/** Every piece and wire of the project, where its record says it is. Says those places. */
export function fill(
  view: View,
  project: Project,
  shapes: Readonly<Record<string, Solid[] | undefined>>,
  meshes: Readonly<Record<string, Piece["mesh"]>>,
  { only, building = false }: { only?: boolean | undefined; building?: boolean } = {},
): Places {
  const look = (partId: string) => {
    const at = project.parts.findIndex((p) => p.id === partId);
    const part = project.parts[at];
    return {
      colour: part && colourOf(project, part),
      tone: at,
      bought: part?.twin_model !== undefined || !!part?.settings.bought,
      control: part && controlOf(project, project.instances.find((i) => i.part_id === partId)?.id ?? ""),
    };
  };
  view.show(
    project.instances.flatMap((i) => {
      if (only && !printable(project, i.part_id)) return [];
      const [solids, mesh] = [shapes[i.part_id], meshes[i.part_id]];
      const on = workedBy(project, i.id);
      const rides = on === i.id ? undefined : on;
      return solids || mesh ? [{ id: i.id, solids: solids ?? [], mesh, rides, ...look(i.part_id) }] : [];
    }),
    building,
  );
  // Before a run, each piece sits where its record says.
  const recorded: Places = Object.fromEntries(
    project.instances.flatMap((i) =>
      i.place.state === "known" ? [[i.id, { at_mm: i.place.at_mm, turn: i.place.turn }]] : [],
    ),
  );
  view.stand(recorded);
  view.wire(
    project.wires.map((wire) => {
      const end = ({ instance_id, pin_id }: typeof wire.from) => {
        const piece = project.instances.find((i) => i.id === instance_id);
        const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
        return { id: instance_id, at: pin?.place?.state === "known" ? pin.place.at_mm : undefined };
      };
      return { from: end(wire.from), to: end(wire.to), via: wireWay(project, wire), colour: wireColour(wire.colour) };
    }),
    building,
  );
  return recorded;
}

/** What a frame of a run lights, shows on a screen and stretches. */
export function show(view: View, project: Project, frame: Frame | undefined, recorded: Places) {
  view.glow(
    new Map(
      Object.entries(frame?.readings ?? {}).flatMap(([id, reading]) =>
        reading.kind === "light" && reading.lit === "yes"
          ? [[id, { colour: reading.colour ?? "#ffd27a", strength: reading.share ?? 1 }] as const]
          : [],
      ),
    ),
  );
  // Also while off, so that the ground stays where it is as a light blinks.
  view.throws(
    new Map(
      project.instances.flatMap(({ id, part_id }) => {
        const part = project.parts.find((p) => p.id === part_id);
        const shape = part && thrown(part);
        if (!shape) return [];
        const reading = frame?.readings[id];
        const on = reading?.kind === "light" && reading.lit === "yes";
        return [[id, { ...shape, on, colour: (reading?.kind === "light" && reading.colour) || "#ffb000" }] as const];
      }),
    ),
  );
  view.screens(
    new Map(
      Object.entries(frame?.readings ?? {}).flatMap(([id, reading]) => {
        const part = project.instances.find((i) => i.id === id)?.part_id;
        const known = project.parts.find((p) => p.id === part);
        if (!known || reading.kind !== "pixels" || !reading.on) return [];
        // Only a screen whose lit area is known. The library's small screen was drawn before parts could say it.
        const lit =
          litArea(known) ??
          (entryOf(known)?.id === "oled-128x64" ? { width: 21.74, height: 10.86, x: 0, y: 2.03 } : undefined);
        return lit ? [[id, { picture: picture(reading), lit }] as const] : [];
      }),
    ),
  );
  view.arena(frame?.arena_mm);
  view.strings(strung(project, frame?.lines, recorded));
}

/** A rubber band's tan, a string's off-white and a spring's steel. */
const LINE_COLOURS: Record<string, number> = { "rubber-band": 0xc98f4e, string: 0xd9d4c7, spring: 0x9aa3af };
/** The way each band, string and spring runs: as the run has it, and before a run between the recorded places. */
function strung(project: Project, now: Frame["lines"], places: Places) {
  return project.instances.flatMap(({ id, part_id, strung: line }) => {
    if (!line) return [];
    const kind = project.parts.find((p) => p.id === part_id)?.twin_model ?? "";
    const points =
      now?.[id]?.points ??
      line.path.flatMap(({ instance_id, at_mm }) => {
        const place = places[instance_id];
        return place ? [add(place.at_mm, turnBy(place.turn, at_mm))] : [];
      });
    return [{ points, colour: LINE_COLOURS[kind] ?? 0x9aa3af }];
  });
}
