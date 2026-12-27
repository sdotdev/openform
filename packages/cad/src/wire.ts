// What the page and the CAD worker say to each other.

/** Every job says all it needs, because the worker may have been stopped since the last one. */
export interface Jobs {
  /**
   * Reads a STEP or STL file and measures its bodies. The bytes are only read.
   * `unit_mm` is how many mm one unit of the file is, for a file that does not say.
   */
  open: { ask: { bytes: Uint8Array; unit_mm?: number }; answer: Opened };
}

export type JobName = keyof Jobs;
export type Job = { [N in JobName]: { job: N } & Jobs[N]["ask"] }[JobName];
export type Result<N extends JobName> = Jobs[N]["answer"];

export interface Unit {
  name: string;
  mm: number;
}

export interface Opened {
  format: "STEP" | "STL";
  /** The unit of the file, or null when it does not say. Then ask the user, show `size`, and open it again with `unit_mm`. */
  unit: Unit | null;
  /** Length along x, y and z of everything in it, in the unit of the file. */
  size: Point;
  bodies: Body[];
  /** What the file has that was not read, in sentences that are ready to show. */
  not_read: string[];
}

export type Point = [number, number, number];

export interface Body {
  /** The part that it belongs to, as the file has it. Several bodies can share it. */
  part: string | null;
  /** Its own name. */
  name: string | null;
  /** As #rrggbb, the one on most faces first. Empty when the file gives none. */
  colours: string[];
  /** Length along x, y and z, or null as long as the unit is not known. */
  size_mm: Point | null;
  /** Null as long as the unit is not known, and for a body that is not closed. */
  volume_mm3: number | null;
  /** Whether its surface has no gaps. Only then does it have a volume. */
  closed: boolean;
  /** What is wrong with it, in sentences that are ready to show. */
  faults: string[];
}

export type ToCad = { id: number } & Job;

export type FromCad =
  /** The job needs the engine, which loads first. */
  | { say: "loading"; id: number }
  /** The job begins, or goes on now that the engine is there. */
  | { say: "started"; id: number }
  | { say: "done"; id: number; answer: Result<JobName>; engine_mb: number }
  /** `broken` means that the engine cannot be used again. */
  | { say: "failed"; id: number; message: string; broken: boolean; engine_mb: number };
