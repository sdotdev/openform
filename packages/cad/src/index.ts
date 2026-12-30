// This file must not import the engine. It is over 20 MB, and only the worker loads it.
export { CadClient, type CadOptions, CadProblem, type CadWorker } from "./client.ts";
export type {
  Body,
  Built,
  Exported,
  Fit,
  FitPair,
  Format,
  Job,
  JobName,
  Made,
  MakeOptions,
  Opened,
  Placing,
  Point,
  Result,
  Size,
  Solids,
  Swing,
  Unit,
  View,
} from "./wire.ts";
