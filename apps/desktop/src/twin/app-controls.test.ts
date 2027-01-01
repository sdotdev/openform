import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { controlsOf } from "./AppControls";

it("reads the buttons that an example's app sends to its board", () => {
  const page = readFileSync(
    new URL("../../../../crates/core/src/example/desk-lamp/app/index.html", import.meta.url),
    "utf8",
  );
  expect(controlsOf(page)).toEqual([
    { send: "1", label: "Light on" },
    { send: "0", label: "Light off" },
  ]);
});

it("reads a button that is held, and the keys that work it", () => {
  const button = '<button type="button" data-send="F" data-release="X" data-keys="w ArrowUp" disabled>Forward</button>';
  expect(controlsOf(button)).toEqual([{ send: "F", label: "Forward", release: "X", keys: ["w", "arrowup"] }]);
});
