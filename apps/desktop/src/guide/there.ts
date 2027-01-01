// A design that an agent sends to a tool may join or wire a part that is there
// without listing it again. It is listed for it here, as the project has it.

import type { Project } from "@openform/contracts";

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
const all = (x: unknown): Json[] => (Array.isArray(x) ? x.filter(isObject) : []);

export function withThere(raw: Json, project: Project): Json {
  const listed = all(raw.parts);
  const named = [
    ...all(raw.wires).flatMap((w) => [w.from, w.to]),
    ...all(raw.joints).flatMap((j) => [j.piece, j.on, j.follows]),
  ].filter(isObject);
  const added: Json[] = [];
  for (const { part } of named) {
    if ([...listed, ...added].some((p) => p.id === part)) continue;
    const there = project.parts.find((p) => p.id === part || p.name.toLowerCase() === String(part).toLowerCase());
    if (!there) continue;
    const pieces = project.instances.filter((i) => i.part_id === there.id);
    added.push({
      id: part,
      name: there.name,
      count: Math.max(1, pieces.length),
      pins: there.pins.map(({ id, label, role }) => ({ id, label: label.slice(0, 20), role })),
      // Where they stand is not read again, as they are not moved.
      at: pieces.filter((i) => i.place.state === "known").map(() => [0, 0, 0]),
    });
  }
  return added.length ? { ...raw, parts: [...listed, ...added] } : raw;
}
