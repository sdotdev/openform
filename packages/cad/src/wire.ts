// What the page and the CAD worker say to each other.

/** Every job says all it needs, because the worker may have been stopped since the last one. */
export interface Jobs {
  /** Reads a STEP file and measures its bodies. The bytes are only read. */
  open_step: { ask: { bytes: Uint8Array }; answer: Opened };
}

export type JobName = keyof Jobs;
export type Job = { [N in JobName]: { job: N } & Jobs[N]["ask"] }[JobName];
export type Result<N extends JobName> = Jobs[N]["answer"];

export interface Opened {
  bodies: Body[];
}

export interface Body {
  /** Length along x, y and z, in mm. */
  size_mm: [number, number, number];
  volume_mm3: number;
}

export type ToCad = { id: number } & Job;

export type FromCad =
  /** The engine is loaded, and this job begins. */
  | { say: "started"; id: number }
  | { say: "done"; id: number; answer: Result<JobName>; engine_mb: number }
  /** `broken` means that the engine cannot be used again. */
  | { say: "failed"; id: number; message: string; broken: boolean; engine_mb: number };
