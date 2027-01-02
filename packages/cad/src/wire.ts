// What the page and the CAD worker say to each other.
import type { Solids as Checked, Geometry, Material, PrintSettings } from "@openform/contracts";
import type { PrintMass } from "@openform/materials/print";

/** Every job says all it needs, because the worker may have been stopped since the last one. */
export interface Jobs {
  /**
   * Reads a STEP or STL file and measures its bodies. The bytes are only read.
   * `unit_mm` is how many mm one unit of the file is, for a file that does not say.
   */
  open: { ask: { bytes: Uint8Array; unit_mm?: number }; answer: Opened };
  /** Makes everything that the app needs of one part. */
  make: { ask: { bytes: Uint8Array; unit_mm?: number } & MakeOptions; answer: Made };
  /**
   * Runs the code of a part, sealed off from everything, and gives a STEP file.
   * `sizes` are the values that differ from those in the code.
   */
  build: { ask: { code: string; sizes?: Record<string, number>; date: string }; answer: Built };
  /**
   * Takes over what a script left, and gives a STEP file, as `build` does. All of it is taken for hostile.
   * `brep` is the text form of Open CASCADE, and `changed` are the sizes that were asked for.
   */
  take: {
    ask: {
      shapes: { brep: string; name: string; colour?: string }[];
      sizes: unknown;
      changed?: Record<string, number>;
      date: string;
    };
    answer: Built;
  };
  /**
   * Says how pieces fit, by their exact solids and at the places that are given.
   * Parts are given once, and `part` of a piece is the place in that list.
   */
  fit: {
    ask: {
      parts: { bytes: Uint8Array; unit_mm?: number; bodies?: number[] }[];
      pieces: { id: string; part: number; at_mm: Point; turn: number[] }[];
      /** Pieces whose boxes are further apart than this, in mm, are only counted. */
      near_mm?: number;
    };
    answer: Fit;
  };
  /**
   * Moves pieces through steps and says, for each run, the first step at which a mover goes into a piece
   * that stands still. `movers` and `pieces` of a hit are places in `pieces`. Each step places every piece.
   */
  swing: {
    ask: {
      parts: { positions: Float32Array; triangles: Uint32Array }[];
      /** The part of each piece, as a place in `parts`. */
      pieces: number[];
      /** Every piece as drawn. What two share there is allowed. */
      drawn: Placing[];
      /** `apart` are pairs of movers that move against each other, as geared pieces do. */
      runs: { movers: number[]; apart?: [number, number][]; steps: Placing[][] }[];
    };
    answer: Swing;
  };
  /**
   * Writes parts to one file for other programs, each where it stands. The file is read again and measured.
   * In a GLB file, `up` of the product becomes the y axis.
   */
  export: {
    ask: {
      format: Format;
      /** `colour` is for a part whose file gives none. */
      parts: { name: string; colour?: string; bytes: Uint8Array; unit_mm?: number; bodies?: number[] }[];
      pieces: { name: string; part: number; at_mm: Point; turn: number[] }[];
      up?: Point;
    };
    answer: Exported;
  };
  /** Estimates what a filament print of these triangles weighs, as `printMass` does. */
  weigh: {
    ask: {
      mesh: { positions: Float32Array; triangles: Uint32Array };
      settings: PrintSettings;
      material: Material;
      date: string;
    };
    answer: PrintMass;
  };
  /** Turns a STEP or STL file into a binary STL file in mm, for a printer. */
  to_stl: {
    ask: { bytes: Uint8Array; unit_mm?: number; bodies?: number[]; mesh_mm?: number };
    answer: { stl: Uint8Array; triangles: number };
  };
}

export interface Placing {
  at_mm: Point;
  turn: number[];
}

export interface Swing {
  runs: ({ step: number; pieces: [number, number]; mm3: number } | null)[];
  /** Pieces whose triangles do not close, so nothing is said of them. */
  open: number[];
}

export type JobName = keyof Jobs;
export type Job = { [N in JobName]: { job: N } & Jobs[N]["ask"] }[JobName];
export type Result<N extends JobName> = Jobs[N]["answer"];

/** A size of a part made by code, that people can change. */
export interface Size {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  unit: "mm" | "deg" | "count";
}

export interface Built {
  /** In the order of the code, with the values that were used. */
  sizes: Size[];
  /** Named points on the part, in its own directions, that other pieces are fixed to. Part code only. */
  mates?: Record<string, [number, number, number]>;
  /** The part. Give it to `make`, as any other STEP file. */
  step: Uint8Array;
  /** What is in that file, read back from it. */
  opened: Opened;
}

export interface MakeOptions {
  /** Which bodies belong to the part, by their place in `Opened.bodies`. All of them when left out. */
  bodies?: number[];
  /** Today, as 2026-12-31, for the evidence of the figures. */
  date: string;
  /** How far the triangles to draw may be from the true surface, in mm, and how far they may turn from one to the next, in radians. */
  view?: { mesh_mm?: number; turn?: number };
  /** As `contactPieces` takes it. */
  contact?: { within_mm?: number; mesh_mm?: number; most?: number };
}

/** The options with every choice made. */
export interface Chosen {
  bodies: number[];
  date: string;
  view: { mesh_mm: number; turn: number };
  contact: { within_mm: number; mesh_mm: number; most: number };
}

/** All of it is in the space of the file, in mm. */
export interface Made {
  /** The file that it was made from, by its SHA-256, and what made it. The same file, options and tool give the same shapes. */
  from: { sha256: string; unit_mm: number; tool: { name: string; version: string }; options: Chosen };
  view: View;
  contact: Solids;
  /** For the part's record. */
  geometry: Geometry;
  /** What to tell the user, in sentences that are ready to show. */
  notes: string[];
}

/** What finds contact in the twin. It goes into a file whose name ends in `.solids.json` as it is, and the core checks it there. */
export type Solids = Checked &
  (
    | {
        /** Each is the smallest solid without dents around its points, in mm. */
        solids: { solid: "hull"; points_mm: Point[] }[];
        /** The furthest that any of them reaches past the part. It makes contact seem early. */
        past_mm: number;
        /** How far the true surface may lie outside of them. It makes contact seem late. */
        mesh_mm: number;
      }
    | { solids: [] /** For the user to read. */; why_none: string }
  );

/** Triangles to draw. */
export interface View {
  /** x, y and z of each corner, in mm. */
  positions: Float32Array;
  /** The way out of the surface at each corner. Null means that each triangle is flat, as in STL. */
  normals: Float32Array | null;
  /** Three corners for each triangle, seen anticlockwise from outside. */
  triangles: Uint32Array;
  /** Which triangles have which colour, in order. `null` means that the file gives none. */
  colours: { triangles: number; colour: string | null }[];
  /** How far they may be from the true surface. Null when the file does not say, as with STL. */
  mesh_mm: number | null;
}

export type Format = "step" | "stl" | "3mf" | "glb";

export interface Exported {
  tool: { name: string; version: string };
  bytes: Uint8Array;
  /** What the file holds, measured on the file itself: along its own axes, in mm. */
  size_mm: Point;
  volume_mm3: number;
  /** Null for STEP, which holds the true surfaces. */
  triangles: number | null;
  /** How far the triangles may be from the true surface. */
  mesh_mm: number | null;
  /** Pieces that are not in the file, and why, ready to show. */
  left_out: { piece: string; why: string }[];
}

export interface Fit {
  tool: { name: string; version: string };
  pairs: FitPair[];
  /** How many pairs are so far apart that only their boxes were compared. */
  far: number;
  near_mm: number;
  /** Closer than this counts as touching. */
  touch_mm: number;
  /** Pieces that were in no comparison, and why, ready to show. */
  not_checked: { piece: string; why: string }[];
}

/** Everything in mm and in the space of the product. */
export type FitPair = { pieces: [string, string] } & (
  | {
      fit: "overlap";
      shared_mm3: number;
      /** How thick what they share is, on average. */
      thick_mm: number;
      box_mm: { min: Point; max: Point };
    }
  | { fit: "touch"; at_mm: Point }
  /** `at_mm` is on the one and on the other, where they are closest. */
  | { fit: "apart"; gap_mm: number; at_mm: [Point, Point] }
  | { fit: "not_checked"; why: string }
);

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
