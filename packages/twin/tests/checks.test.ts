import { expect, test } from "vitest";
import { checked } from "../src/twin.ts";
import { exampleSetup, fromExample } from "./build.ts";

const at = { requirement_id: "r1", at_seconds: 6 };
const buzzer = { ...at, instance_id: "buzzer", field: "hz", min: 1 };

test("a check is met only by what was really read", () => {
  expect(checked(buzzer, { kind: "sound", hz: 2000 }, "").met).toBe(true);
  expect(checked(buzzer, { kind: "sound", hz: 0 }, "")).toMatchObject({
    met: false,
    found: "At 6 s, buzzer hz was 0 (wanted at least 1).",
  });
  expect(checked(buzzer, undefined, "").met).toBe(false);
  const light = { ...at, instance_id: "led", field: "lit", equals: "no" };
  expect(checked(light, { kind: "light", lit: "unknown" }, "").met).toBe(false);
  expect(checked(light, { kind: "light", lit: "no" }, "").met).toBe(true);
  const screen = { ...at, instance_id: "lcd", field: "rows", contains: "250 g" };
  const rows = { kind: "characters", on: true, backlight: true, drawn: [], rows: ["Weight", "  250 g"] } as const;
  expect(checked(screen, { ...rows, rows: [...rows.rows], drawn: [] }, "").met).toBe(true);
  expect(checked({ ...at, contains: "ready" }, undefined, "ready\n").met).toBe(true);
});

test("a run sees its checks at their times, unless somebody steps in by hand", () => {
  const { simulation } = exampleSetup();
  const press = { input: "press", instance_id: simulation.boards[0]?.instance_id ?? "" } as const;
  const run = () =>
    fromExample({
      simulation: {
        ...simulation,
        inputs: [{ at_seconds: 0.01, input: press }],
        checks: [{ requirement_id: "r1", at_seconds: 0.02, contains: "never printed" }],
      },
    });
  const twin = run();
  twin.runTo(0.05);
  expect(twin.frame().checks).toMatchObject([{ requirement_id: "r1", at_seconds: 0.02, met: false }]);
  twin.give(press);
  expect(twin.frame().checks).toBeUndefined();
});
