import { expect, test } from "vitest";
import { viewKey } from "./keys";

test("numbers show the sides, and Shift the opposite ones", () => {
  expect(viewKey({ key: "1", code: "Digit1" })).toEqual({ do: "look", angle: 0, height: 0 });
  expect(viewKey({ key: "!", code: "Digit1", shiftKey: true })).toMatchObject({ angle: Math.PI });
  expect(viewKey({ key: "7", code: "Numpad7" })).toMatchObject({ height: Math.PI / 2 });
});

test("letters frame and move, arrows turn or slide, and the app keeps Ctrl", () => {
  expect(viewKey({ key: "F", shiftKey: true })).toEqual({ do: "frame" });
  expect(viewKey({ key: "ArrowLeft" })).toMatchObject({ do: "turn" });
  expect(viewKey({ key: "ArrowLeft", shiftKey: true })).toMatchObject({ do: "pan" });
  expect(viewKey({ key: "s", code: "KeyS", ctrlKey: true })).toBeUndefined();
  expect(viewKey({ key: "0", code: "Digit0", metaKey: true })).toBeUndefined();
});
