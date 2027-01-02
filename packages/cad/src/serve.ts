import { printMass } from "@openform/materials/print";
import type { ManifoldToplevel } from "manifold-3d";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { build, take } from "./code.ts";
import type { Engine } from "./engine.ts";
import { exportTo } from "./export.ts";
import { fit } from "./fit.ts";
import { make, toStl } from "./make.ts";
import { openStep } from "./open-step.ts";
import { isStl, openStl } from "./open-stl.ts";
import { isPart21 } from "./part21.ts";
import { Refused } from "./refused.ts";
import { swing } from "./swing.ts";
import type { FromCad, Job, JobName, Result, ToCad } from "./wire.ts";

/** The most that the engine may hold, in MB. */
export const MOST_MB = 1024;
/** The engine would run out of memory long before a file of this size is read. */
const MOST_BYTES = 300 * 2 ** 20;

export interface Host {
  load(): Promise<Engine>;
  /** The small engine that cuts shapes into contact pieces. */
  manifold(): Promise<ManifoldToplevel>;
  /** A new box for the code of a part. */
  quick(): Promise<QuickJSWASMModule>;
  send(message: FromCad): void;
}

/** Does a job. It asks for the engine only when it needs it, because that takes time and 100 MB. */
async function work(job: Job, engine: () => Promise<Engine>, { manifold, quick }: Host): Promise<Result<JobName>> {
  switch (job.job) {
    case "build":
      return build(await engine(), quick, job);
    case "take":
      return take(await engine(), job);
    case "export":
      return exportTo(engine, job);
    case "fit":
      return fit(await engine(), await manifold(), job);
    case "swing":
      return swing(await manifold(), job);
    case "weigh":
      return printMass(await manifold(), job.mesh, job.settings, job.material, job.date);
    case "open":
    case "to_stl":
    case "make": {
      const { bytes, unit_mm } = job;
      if (unit_mm !== undefined && !(unit_mm > 0 && unit_mm <= 1e6)) throw new Refused("That unit is not possible.");
      if (bytes.length > MOST_BYTES) throw new Refused("This file is larger than 300 MB, which is too much to open.");
      const step = isPart21(bytes);
      if (!step && !isStl(bytes)) throw new Refused(strange(bytes));
      if (job.job === "make") return make(job, step, engine, manifold);
      if (job.job === "to_stl") return toStl(job, step, engine);
      return step ? openStep(await engine(), bytes, unit_mm) : openStl(bytes, unit_mm);
    }
    default:
      throw new Refused("The CAD engine got a job that it does not know.");
  }
}

function strange(bytes: Uint8Array): string {
  const known = "openform can open STEP files (.step, .stp) and STL files (.stl).";
  if (!bytes.length) return "This file is empty.";
  // The first bytes of ZIP and gzip files.
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    return `This file is compressed. Unpack it first. ${known}`;
  }
  return `This is not a STEP or STL file, or its start or end is missing. ${known}`;
}

/** Does the jobs that arrive, one at a time. */
export function serve(host: Host): (message: ToCad) => void {
  const { load, send } = host;
  let engine: Engine | undefined;
  const obey = async (message: ToCad) => {
    const { id } = message;
    let loading = false;
    const ready = async () => {
      if (engine) return engine;
      loading = true;
      // Loading has a time limit of its own.
      send({ say: "loading", id });
      engine = await load();
      loading = false;
      send({ say: "started", id });
      return engine;
    };
    send({ say: "started", id });
    try {
      const answer = await work(message, ready, host);
      if (engine?.full()) throw new Error("Out of memory.");
      send({ say: "done", id, answer, engine_mb: engine?.mb() ?? 0 });
    } catch (error) {
      // Once it is out of memory, nothing that it says about the file can be trusted.
      const broken = engine?.full() || !(error instanceof Refused) || error.broken;
      let text = "The CAD engine ran into a fault with this part, and was stopped. The file may be damaged.";
      if (loading) {
        text = `The CAD engine could not be loaded: ${error instanceof Error ? error.message : String(error)}`;
      } else if (engine?.keep.over) {
        text =
          "The code of this part makes too many lines and shapes. They would fill the computer's memory, so it was stopped. Draw with fewer lines, or take fewer steps.";
      } else if (engine?.full()) {
        text = `This part needs more than ${engine.most_mb} MB of memory, so the CAD engine was stopped. Simplify the part, or split it.`;
      } else if (error instanceof Refused) text = error.message;
      send({ say: "failed", id, message: text, broken, engine_mb: engine?.mb() ?? 0 });
    } finally {
      engine?.keep.free();
    }
  };
  let queue = Promise.resolve();
  return (message) => {
    queue = queue.then(() => obey(message));
  };
}
