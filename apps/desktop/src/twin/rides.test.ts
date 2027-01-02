import type { Project } from "@openform/contracts";
import { expect, it } from "vitest";
import { grab, workedBy } from "./hands";
import type { TwinStore } from "./store";

it("takes a press on a cap to the button that it is fixed to, and no other", () => {
  const project = {
    parts: [{ id: "button", twin_model: "push-button" }, { id: "cap" }],
    instances: [
      { id: "key", part_id: "button" },
      { id: "cap", part_id: "cap" },
      { id: "lid", part_id: "cap" },
    ],
    joints: [
      { parent: "key", child: "cap", moves: { motion: "fixed" } },
      { parent: "chassis", child: "key", moves: { motion: "fixed" } },
    ],
  } as unknown as Project;
  expect(["cap", "key", "lid"].map((id) => workedBy(project, id))).toEqual(["key", "key", "lid"]);
});

it("holds a click made while a run opens again, and lets no older one end a newer press", () => {
  const sent: string[] = [];
  const frames = new Set<() => void>();
  let seconds = 4;
  const store = {
    getState: () => ({ frame: { seconds } }),
    onFrame: (f: () => void) => (frames.add(f), () => frames.delete(f)),
    act: (input: { input: string }) => sent.push(input.input),
  } as unknown as TwinStore;
  const click = () => grab(store, "button", "key" as never, undefined, { x: [1, 0], y: [0, 1] });
  const run = (to: number) => {
    seconds = to;
    for (const f of [...frames]) f();
  };
  click().end();
  const second = click();
  run(4.3);
  expect(sent).toEqual(["press", "press"]);
  run(4.4);
  second.end();
  expect(sent).toEqual(["press", "press", "let_go"]);
});
