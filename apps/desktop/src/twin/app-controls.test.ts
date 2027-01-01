import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { controlsOf, sticksOf } from "./AppControls";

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

it("reads the joysticks of the robot arm's app", () => {
  const page = readFileSync(
    new URL("../../../../crates/core/src/example/robot-arm/app/index.html", import.meta.url),
    "utf8",
  );
  expect(sticksOf(page).map((s) => [s.keys, s.up, s.left, s.down, s.right, s.rest])).toEqual([
    ["w a s d", "f", "r", "b", "l", "y x"],
    ["ArrowUp ArrowLeft ArrowDown ArrowRight", "u", "o", "d", "c", "z w"],
  ]);
  expect(controlsOf(page)).toEqual([{ send: "p", label: "Pick up or let go" }]);
});
