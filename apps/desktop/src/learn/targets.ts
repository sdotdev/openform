// What the arrows of learning mode point at for a picked piece, and in words why
// one of them is missing.
import type { InstanceId, PinAt, Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import type { Missing, Target } from "./arrows";

const pinKey = (instance: InstanceId, pin: string) => `${instance} ${pin}`;

/**
 * The piece first, then its wired pins and where their wires go, then what it is
 * joined to or touches. A pin whose place is not known has no arrow, and so has a
 * piece that is not drawn.
 */
export function targetsOf(
  project: Project,
  id: InstanceId,
  drawn: (piece: InstanceId) => boolean,
  touches: Frame["touches"] = [],
): Target[] {
  const { instances, parts, joints, wires } = project;
  const nameOf = (piece: InstanceId) => instances.find((i) => i.id === piece)?.name ?? piece;
  const pinAt = ({ instance_id, pin_id }: PinAt): Target[] => {
    const part = parts.find((p) => p.id === instances.find((i) => i.id === instance_id)?.part_id);
    const pin = part?.pins.find((p) => p.id === pin_id);
    if (!drawn(instance_id) || pin?.place.state !== "known") return [];
    const label = instance_id === id ? pin.label : `${nameOf(instance_id)} ${pin.label}`;
    return [{ key: pinKey(instance_id, pin_id), piece: instance_id, label, at_mm: pin.place.at_mm }];
  };
  const mine = wires.flatMap(({ from, to }) =>
    from.instance_id === id ? [[from, to] as const] : to.instance_id === id ? [[to, from] as const] : [],
  );
  const near = new Map<InstanceId, Set<string>>();
  const add = (piece: InstanceId | undefined, how: string) => {
    if (piece !== undefined && piece !== id && drawn(piece)) near.set(piece, (near.get(piece) ?? new Set()).add(how));
  };
  for (const { child, parent, driven_by } of joints) {
    if (child === id) {
      add(parent, "holds it");
      add(driven_by?.motor, "moves it");
    }
    if (parent === id) add(child, "held by it");
    if (driven_by?.motor === id) add(child, "moved by it");
  }
  for (const { pieces, now } of touches)
    if (now && pieces.includes(id))
      add(
        pieces.find((piece) => piece !== id),
        "touches it",
      );
  const all = [
    ...(drawn(id) ? [{ key: id, piece: id, label: nameOf(id) }] : []),
    ...mine.flatMap(([own]) => pinAt(own)),
    ...mine.flatMap(([, other]) => pinAt(other)),
    ...[...near].map(([piece, how]) => ({ key: piece, piece, label: [nameOf(piece), ...how].join(", ") })),
  ];
  // Two wires can go to one pin.
  return [...new Map(all.map((t) => [t.key, t])).values()];
}

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** Said beside the picture, so that a missing arrow is not taken for a fact. */
export function missingWords(
  targets: readonly Target[],
  missing: ReadonlyMap<string, Missing>,
  cutOpen = false,
): string[] {
  const those = (why: Missing) =>
    list.format(targets.filter((t) => missing.get(t.key) === why).map((t) => t.label.split(",")[0] ?? t.label));
  const [out, behind, room] = [those("out_of_sight"), those("behind"), those("no_room")];
  return [
    ...(out
      ? [
          `No arrow to ${out}: not in sight from here. Turn the picture${cutOpen ? ", or move the cut," : ""} to see more.`,
        ]
      : []),
    ...(behind ? [`Dashed arrow to ${behind}: something is in front of it.`] : []),
    ...(room ? [`No room in the picture for an arrow to ${room}.`] : []),
  ];
}
