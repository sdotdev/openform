import type { Project } from "@openform/contracts";
import { expect, it } from "vitest";
import { cameraAim } from "./camera";

const project = (name: string, library?: string) =>
  ({
    parts: [{ id: "p", settings: library ? { library: { kind: "word", value: library } } : {} }],
    instances: [
      { id: "c", part_id: "p", name, place: { state: "known", at_mm: [0, 0, 0], turn: [0.5, 0.5, 0.5, 0.5] } },
    ],
  }) as unknown as Project;

it("looks where the camera's lens faces, and moves with it", () => {
  expect(cameraAim(project("Camera"))).toEqual({ yaw: 0, pitch: 0 });
  // The same, turned a quarter to the left about the upright.
  const s = Math.SQRT1_2;
  const turned = cameraAim(project("Camera"), { c: { at_mm: [0, 0, 0], turn: [0, s, s, 0] } });
  expect(turned?.yaw).toBeCloseTo(90);
  expect(turned?.pitch).toBeCloseTo(0);
  expect(cameraAim(project("Camera mount"))).toBeUndefined();
  expect(cameraAim(project("USB camera board", "camera-usb-38"))).toEqual({ yaw: 0, pitch: 0 });
});
