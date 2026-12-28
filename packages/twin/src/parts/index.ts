import type { Part } from "@openform/contracts";
import type { PartModel } from "./model.ts";
import { driver, motor, servo } from "./motors.ts";
import { characterScreen, pixelScreen } from "./screens.ts";
import { button, dial, light, resistor } from "./simple.ts";

/** Every part that the twin can run, by the `twin_model` in its record. */
export const MODELS: ReadonlyMap<string, PartModel> = new Map(
  [button, resistor, light, dial, servo, motor, driver, characterScreen, pixelScreen].map((m) => [m.name, m]),
);

/** The one board that the twin runs, by the `twin_model` in its part. */
export const BOARD = "uno-r3";

/** The model of a part, when its record has the pins that the model needs. */
export function modelOf({ twin_model, pins }: Part): PartModel | undefined {
  const model = MODELS.get(twin_model ?? "");
  if (!model?.pins.every((id) => pins.some((p) => p.id === id))) return undefined;
  if (model.outputs?.some((id) => pins.some((p) => p.id === id && p.role !== "output"))) return undefined;
  return model;
}
