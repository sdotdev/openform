// Looks for another size of a part made by code that keeps two pieces apart.

import type { Made, Size } from "@openform/cad";
import type { InstanceId, Part, PartId, Project } from "@openform/contracts";
import { type Change, type Fix, type Resized, sizeText, standsStill, type TwinClient } from "@openform/twin";
import type { Mesh } from "../cad/files";
import type { Remedy } from "../guide/blocks";

/** The sizes of a part that differ from its code. */
export type Changed = Record<string, number>;

/** A part made by code, to try with other sizes. Nothing is saved. */
export interface Sized {
  /** With the values that the part has now. */
  sizes: Size[];
  changed: Changed;
  /** Throws when the code cannot make the part with these. */
  make(changed: Changed, stop: AbortSignal): Promise<Made>;
}

/** What this needs of the CAD work. */
export interface Shaper {
  /** Nothing for a part that is not made by code. */
  sized(partId: PartId): Promise<Sized | undefined>;
  /** Makes the part with these, and saves it. Gives back why it could not. */
  save(partId: PartId, changed: Changed): Promise<string | undefined>;
  /** The sizes as they are saved now. */
  saved(partId: PartId): Promise<Changed | undefined>;
}

/** A fix that is another size of a part. */
export interface SizeChange {
  part_id: PartId;
  before: Changed;
  after: Changed;
  /** The part as it would be, to draw. */
  mesh: Mesh;
}

export type Offer = Fix & { size?: SizeChange };

/** Sizes are a whole number of these, in mm or degrees, so that a person can use the figure. */
const NICE = 0.5;
/** How many sizes of one part are tried in a run of their own. */
const TRIES = 2;

const list = new Intl.ListFormat("en", { type: "conjunction" });
const said = (ids: string[]) => list.format(ids.map((id) => `"${id}"`));

const unit = { mm: " mm", deg: " degrees", count: "" };
export const words = (value: number, size: Size) => `${Number(value.toFixed(3))}${unit[size.unit]}`;

/** What a part would be with other sizes, as the twin takes it. Nothing when nobody can tell what it touches. */
function resized(part: Part, size: Size, value: number, made: Made): Resized | undefined {
  const { contact, geometry } = made;
  if ("why_none" in contact) return undefined;
  const { solids, past_mm, mesh_mm } = contact;
  return {
    part: part.mass.from === "calculated" ? { ...part, mass: { ...part.mass, geometry } } : part,
    solids,
    closeness: { past_mm, mesh_mm },
    size: size.label,
    before: words(size.value, size),
    after: words(value, size),
  };
}

/**
 * The sizes that an AI asks for, made but not tried yet. Gives back what is
 * wrong with them in words that the AI can act on.
 */
export async function askedSizes(
  project: Project,
  { pieces, sizes }: Pick<Remedy, "pieces" | "sizes">,
  shaper: Shaper,
  stop: AbortSignal,
): Promise<{ change: Change; resized: Resized; size: SizeChange } | { wrong: string }> {
  const part = project.parts.find((p) => p.id === sizes[0]?.part);
  if (!part) return { wrong: `There is no part "${sizes[0]?.part}".` };
  if (!pieces.some((id) => project.instances.find((i) => i.id === id)?.part_id === part.id))
    return { wrong: `${part.name} is not one of the two that touch. Change a size of one of those.` };
  const sized = await shaper.sized(part.id);
  stop.throwIfAborted();
  if (!sized) return { wrong: `${part.name} is not made by code in openform, so it has no sizes that can be changed.` };
  const after = { ...sized.changed };
  const steps: { size: Size; to: number }[] = [];
  for (const { size: id, to } of sizes) {
    const size = sized.sizes.find((s) => s.id === id);
    if (!size) return { wrong: `${part.name} has no size "${id}". It has ${said(sized.sizes.map((s) => s.id))}.` };
    if (to < size.min || to > size.max)
      return {
        wrong: `"${size.label}" of ${part.name} goes from ${size.min} to ${words(size.max, size)}, not to ${to}.`,
      };
    if (size.unit === "count" && !Number.isInteger(to))
      return { wrong: `"${size.label}" of ${part.name} is a whole number.` };
    if (to === size.value) return { wrong: `"${size.label}" of ${part.name} is ${words(to, size)} already.` };
    after[id] = to;
    steps.push({ size, to });
  }
  const [first] = steps;
  if (!first) return { wrong: "It changes nothing." };
  let made: Made;
  try {
    made = await sized.make(after, stop);
  } catch (error) {
    stop.throwIfAborted();
    if ((error as { kind?: unknown }).kind !== "refused") throw error;
    return { wrong: `${part.name} cannot be made with that. ${(error as Error).message}` };
  }
  const shape = resized(part, first.size, first.to, made);
  if (!shape) return { wrong: `openform cannot tell what ${part.name} would touch with that shape.` };
  return {
    resized: shape,
    size: { part_id: part.id, before: sized.changed, after, mesh: made.view },
    change: {
      kind: "resize_part",
      text: steps
        .map(({ size, to }) =>
          sizeText({ part, size: size.label, before: words(size.value, size), after: words(to, size) }),
        )
        .join(" "),
      changes: steps.map(({ size, to }) => ({
        what: `${size.label} of ${part.name}`,
        before: words(size.value, size),
        after: words(to, size),
      })),
      records: [],
      look_at: [],
    },
  };
}

/**
 * For each of the two that is made by code, the smallest change of one size
 * that keeps them apart, tried in a whole run. First it looks at a size as far
 * as it may go. When that is enough, it halves the way back until it has the
 * smallest step that still is.
 */
export async function findSizes(
  project: Project,
  pieces: [InstanceId, InstanceId],
  shaper: Shaper,
  client: Pick<TwinClient, "lookAtSize" | "trySize">,
  tell: (text: string) => void,
  stop: AbortSignal,
): Promise<{ offers: Offer[]; tried: string[] }> {
  const offers: Offer[] = [];
  const tried: string[] = [];
  // What moves does the product's work, so another size of what stands still comes first.
  const order = [...pieces].sort((a, b) => Number(standsStill(project, b)) - Number(standsStill(project, a)));
  const ids = new Set(order.map((id) => project.instances.find((i) => i.id === id)?.part_id));
  for (const id of ids) {
    const part = project.parts.find((p) => p.id === id);
    if (!part) continue;
    const sized = await shaper.sized(part.id);
    stop.throwIfAborted();
    if (!sized?.sizes.length) continue;
    tried.push(part.name);
    const found: { size: Size; value: number; made: Made; resized: Resized; share: number }[] = [];
    for (const size of sized.sizes) {
      // One more hole or tooth is another product, and not a little more of the same.
      if (size.unit === "count") continue;
      for (const way of [1, -1]) {
        const least = Math.floor((way * size.value) / NICE + 1e-9) + 1;
        const most = Math.floor((way * (way > 0 ? size.max : size.min)) / NICE + 1e-9);
        const at = (step: number) => way * step * NICE + 0;
        const look = async (step: number) => {
          tell(`Looking at ${part.name} with "${size.label}" at ${words(at(step), size)}.`);
          let made: Made;
          try {
            made = await sized.make({ ...sized.changed, [size.id]: at(step) }, stop);
          } catch (error) {
            // Not every size makes a part. An engine that breaks, or was stopped, is another matter.
            if ((error as { kind?: unknown }).kind !== "refused") throw error;
            return undefined;
          }
          const one = resized(part, size, at(step), made);
          const fit = one && (await client.lookAtSize(pieces, one));
          stop.throwIfAborted();
          return one && fit?.enough ? { made, resized: one, inside: fit.inside } : undefined;
        };
        if (most < least) continue;
        let good = await look(most);
        if (!good) continue;
        let [low, high] = [least - 1, most];
        while (high - low > 1) {
          const middle = Math.floor((low + high) / 2);
          const next = await look(middle);
          if (next) [good, high] = [next, middle];
          else low = middle;
        }
        if (good.inside) continue;
        const value = at(high);
        const share = Math.abs(value - size.value) / Math.max(Math.abs(size.value), NICE);
        found.push({ size, value, made: good.made, resized: good.resized, share });
      }
    }
    found.sort((a, b) => a.share - b.share);
    let failed: Offer | undefined;
    for (const { size, value, made, resized } of found.slice(0, TRIES)) {
      tell(`Trying in a run: ${sizeText(resized)}`);
      const fix = await client.trySize(pieces, resized);
      stop.throwIfAborted();
      const after = { ...sized.changed, [size.id]: value };
      const offer = { ...fix, size: { part_id: part.id, before: sized.changed, after, mesh: made.view } };
      failed ??= offer;
      if (!fix.works) continue;
      failed = undefined;
      offers.push(offer);
      break;
    }
    if (failed) offers.push(failed);
  }
  return { offers, tried };
}
