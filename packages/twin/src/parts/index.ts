import type { PartModel } from "./model.ts";
import { driver, motor, servo } from "./motors.ts";
import { characterScreen, pixelScreen } from "./screens.ts";
import { button, dial, light, resistor } from "./simple.ts";

/** Every part that the twin can run, by the `twin_model` in its record. */
export const MODELS: ReadonlyMap<string, PartModel> = new Map(
  [button, resistor, light, dial, servo, motor, driver, characterScreen, pixelScreen].map((m) => [m.name, m]),
);
