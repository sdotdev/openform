// Every step of every example's guide can be done: what it adds comes to its place through nothing.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { leastBlocked, reachOf, wayIn, waysIn } from "../src/way-in.ts";

// What goes in in a way that a straight line through boxes cannot show.
const BY_HAND: Record<string, string> = {
  "desk-lamp neck": "the post with its pin is bent back a little and springs in",
  "robot-arm upper-arm": "the post with its pin is bent back a little and springs in",
  "flower post": "its teeth turn the petals and the drive gear as it slides down",
  "flower drive-gear": "the batteries only rest on the base and are moved aside",
  "waving-cat paw-servo": "it slides into its pocket from the side; the cat's convex parts fill the pocket a little",
  "robot-arm jaw-2": "it snaps over the head of its pin, which is a little wider than its hole",
};

it.each(["car", "desk-lamp", "drawing-robot", "flower", "robot-arm", "rocket", "waving-cat"])(
  "every part of the %s can be put in at its step",
  (key) => {
    const root = new URL(`../../../crates/core/src/example/${key}/`, import.meta.url);
    const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
    const reach = (id: string) => {
      const piece = read(`instances/${id}.json`);
      const files: { path: string; sha256: string }[] = read(`artifacts/${piece.part_id}-shape.json`).latest.files;
      const made = read(`artifacts/files/${files.find((f) => f.path.endsWith("part.solids.json"))!.sha256}`);
      return reachOf(made.solids, piece.place.at_mm, piece.place.turn);
    };
    const there: ReturnType<typeof reach> = [];
    const placed = new Set<string>();
    const blocked: string[] = [];
    for (const step of readdirSync(new URL("steps", root)).sort()) {
      for (const id of (read(`steps/${step}`).pieces ?? []) as string[]) {
        if (placed.has(id)) continue;
        const piece = reach(id);
        // The cat's colours are part of its one print.
        if (key === "waving-cat" && ["red", "gold", "pink", "face"].includes(id)) {
          placed.add(id);
          there.push(...piece);
          continue;
        }
        if (!(`${key} ${id}` in BY_HAND) && !wayIn(piece, there, waysIn([0, 0, 1]))) blocked.push(id);
        there.push(...piece);
        placed.add(id);
      }
    }
    expect(blocked).toEqual([]);
  },
  60_000,
);

it("shows a piece going into a pocket from the side it opens to", () => {
  const box = (at: [number, number, number], half: [number, number, number]) =>
    reachOf([{ solid: "box", at_mm: at, half_mm: half }], [0, 0, 0], [0, 0, 0, 1]);
  // Walls on both sides in x, a floor, a roof and a back: open towards +y only.
  const pocket = [
    ...box([-6, 0, 0], [1, 5, 5]),
    ...box([6, 0, 0], [1, 5, 5]),
    ...box([0, -6, 0], [7, 1, 7]),
    ...box([0, 0, -6], [7, 5, 1]),
    ...box([0, 0, 6], [7, 5, 1]),
  ];
  const piece = box([0, 0, 0], [4.8, 4, 4.8]);
  expect(wayIn(piece, pocket, waysIn([0, 0, 1]))).toEqual([0, 1, 0]);
  expect(leastBlocked(piece, pocket, waysIn([0, 0, 1]))).toEqual([0, 1, 0]);
});
