import type { Engine } from "./engine.ts";
import { openStep } from "./open-step.ts";
import { Refused } from "./refused.ts";
import type { FromCad, Job, JobName, Result, ToCad } from "./wire.ts";

/** The most that the engine may hold, in MB. */
export const MOST_MB = 1024;

export interface Host {
  load(): Promise<Engine>;
  send(message: FromCad): void;
}

function work(engine: Engine, job: Job): Promise<Result<JobName>> {
  switch (job.job) {
    case "open_step":
      return openStep(engine, job.bytes);
    default:
      throw new Refused("The CAD engine got a job that it does not know.");
  }
}

/** Does the jobs that arrive, one at a time. The engine loads with the first. */
export function serve({ load, send }: Host): (message: ToCad) => void {
  let engine: Engine | undefined;
  const obey = async (message: ToCad) => {
    const { id } = message;
    try {
      engine ??= await load();
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      send({ say: "failed", id, message: `The CAD engine could not be loaded: ${why}`, broken: true, engine_mb: 0 });
      return;
    }
    send({ say: "started", id });
    try {
      const answer = await work(engine, message);
      if (engine.full()) throw new Error("Out of memory.");
      send({ say: "done", id, answer, engine_mb: engine.mb() });
    } catch (error) {
      // Once it is out of memory, nothing that it says about the file can be trusted.
      const broken = engine.full() || !(error instanceof Refused);
      let text = "The CAD engine ran into a fault with this part, and was stopped. The file may be damaged.";
      if (engine.full()) {
        text = `This part needs more than ${engine.most_mb} MB of memory, so the CAD engine was stopped. Simplify the part, or split it.`;
      } else if (error instanceof Refused) text = error.message;
      send({ say: "failed", id, message: text, broken, engine_mb: engine.mb() });
    } finally {
      engine.keep.free();
    }
  };
  let queue = Promise.resolve();
  return (message) => {
    queue = queue.then(() => obey(message));
  };
}
