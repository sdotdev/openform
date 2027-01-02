import type { Project } from "@openform/contracts";
import { expect, it } from "vitest";
import { cameras } from "./camera";

const project = (name: string, settings: Record<string, string> = {}) =>
  ({
    parts: [
      {
        id: "p",
        settings: Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, { kind: "word", value: v }])),
      },
    ],
    instances: [{ id: "c", part_id: "p", name }],
  }) as unknown as Project;

it("finds the product's cameras and the place each is used in", () => {
  expect(cameras(project("Camera"))).toEqual([{ id: "c", name: "Camera", scene: "office" }]);
  expect(cameras(project("Camera mount"))).toEqual([]);
  const sold = project("USB camera board", { library: "camera-usb-38", scene: "outdoors" });
  expect(cameras(sold)[0]?.scene).toBe("outdoors");
  expect(cameras(project("Webcam", { scene: "the moon" }))[0]?.scene).toBe("office");
});
