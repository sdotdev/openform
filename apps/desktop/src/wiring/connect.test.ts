import { checkWires } from "@openform/twin";
import { describe, expect, test } from "vitest";
import { example } from "../../../../crates/contracts/ts/example";
import { atOf, colourFor, judged, nextPin } from "./connect";
import { drawWiring } from "./layout";
import { pinKey } from "./nets";

const at = (instance_id: string, pin_id: string) => ({ instance_id, pin_id });
const picture = drawWiring(example, true);

describe("joining pins by hand", () => {
  test("a key gives back its pin", () => {
    expect(atOf(pinKey(at("board", "d9")))).toEqual(at("board", "d9"));
  });

  test("every pin is judged by the same rules as the lists", () => {
    const all = judged(example, picture, pinKey(at("board", "5v")), checkWires(example).problems);
    expect(all.get(pinKey(at("board", "5v")))?.no).toBe("A wire needs two different pins.");
    expect(all.get(pinKey(at("shoulder", "power")))?.no).toBe("There is a wire between these two already.");
    expect(all.get(pinKey(at("button", "b1")))?.brings.length).toBeGreaterThan(0);
  });

  test("a new wire is black to ground, red from a supply, and else a signal colour", () => {
    expect(colourFor(example, at("board", "a4"), at("button", "b1"))).toBe("black");
    expect(colourFor(example, at("board", "5v"), at("button", "a2"))).toBe("red");
    expect(["black", "red"]).not.toContain(colourFor(example, at("board", "a4"), at("button", "a2")));
  });

  test("the arrow keys go to the next pin that way, and stay at the edge", () => {
    const [piece] = picture.pieces;
    const [first, second] = [...(piece?.pins ?? [])]
      .sort((a, b) => a.y - b.y)
      .map((p) => pinKey(at(piece?.id as string, p.id)));
    expect(nextPin(picture, first as string, "ArrowDown")).toBe(second);
    expect(nextPin(picture, first as string, "ArrowUp")).toBe(first);
    expect(nextPin(picture, first as string, "ArrowRight")).not.toBe(first);
  });
});
