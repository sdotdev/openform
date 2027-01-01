// A design that an agent sends to a tool may join or wire a part that is there
// without listing it again. It is listed for it here, as the project has it.

import type { Project } from "@openform/contracts";

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
const all = (x: unknown): Json[] => (Array.isArray(x) ? x.filter(isObject) : []);

export function withThere(given: Json, project: Project): Json {
  // A copy, as a reference by name is rewritten to the part's id.
  const raw = structuredClone(given);
  const listed = all(raw.parts);
  const named = [
    ...all(raw.wires).flatMap((w) => [w.from, w.to]),
    ...all(raw.joints).flatMap((j) => [j.piece, j.on, j.follows]),
  ].filter(isObject);
  const added: Json[] = [];
  for (const ref of named) {
    if ([...listed, ...added].some((p) => p.id === ref.part)) continue;
    const there = project.parts.find(
      (p) => p.id === ref.part || p.name.toLowerCase() === String(ref.part).toLowerCase(),
    );
    if (!there) continue;
    // A name such as "Pot and stem" is not an id that a design may use.
    const has = [...listed, ...added].find((p) => p.id === there.id || p.name === there.name);
    ref.part = has?.id ?? there.id;
    if (has) continue;
    const pieces = project.instances.filter((i) => i.part_id === there.id);
    added.push({
      id: there.id,
      name: there.name,
      count: Math.max(1, pieces.length),
      pins: there.pins.map(({ id, label, role }) => ({ id, label: label.slice(0, 20), role })),
    });
  }
  return { ...raw, parts: [...listed, ...added] };
}
