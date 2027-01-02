import type { Input, Part, Unit } from "@openform/contracts";
import type { Element, NetState } from "../circuit.ts";
import type { Load } from "../load.ts";
import type { ProblemKind } from "../problems.ts";

/** What a part model may know: its own record, its own pins, and the time. Never the firmware. */
export interface Surroundings {
  readonly part: Part;
  /** The name of this piece, for messages. */
  readonly name: string;
  /** Such as "Shoulder servo GND", for messages. */
  pinName(pin: string): string;
  readonly seconds: number;
  /** Whether its ground and its supply are connected, with a voltage that it accepts. Unknown when that voltage is. */
  readonly powered: boolean | "unknown";
  /** Takes every supply of the product away, or gives it back. */
  power(on: boolean): void;
  net(pin: string): number;
  volts(pin: string): { state: NetState; volts?: number };
  /**
   * Whether a supply or an output holds this pin itself. Behind a resistance, the
   * voltage drops as soon as a part takes current that the circuit does not know.
   */
  held(pin: string): boolean;
  /** Puts something between its pins. Change it only through `change`. */
  add<K extends Element["kind"]>(element: Element & { kind: K }): Element & { kind: K };
  /** Holds a pin at a voltage from inside the part. NaN when the voltage is not known, undefined to let go. */
  hold(pin: string, volts: number | undefined): void;
  change(what: () => void): void;
  amps(element: Element): number | undefined;
  /** Whether current can flow through it now, also when none does. */
  closed(element: Element): boolean;
  /** Calls `what` so much later, finer than a tick. Absent on a board that cannot. */
  after: ((seconds: number, what: () => void) => void) | undefined;
  /** For a product with wheels, how far in mm the wall is that way, `look` being in the part's own space. */
  wallAhead(look: [number, number, number]): number | undefined;
  /** Sends by radio to every other part. Nothing goes out without power. */
  transmit(text: string): void;
  /** Starts a problem, or keeps it going. Returns what `solved` needs. */
  problem(kind: ProblemKind, text: string, pins?: string[]): string;
  solved(problem: string | undefined): void;
  /** Adds to what this run could not check. For a missing figure that does not stop the part. */
  unsure(text: string): void;
}

/** What a motor needs to go on, against what it has. In N·mm when it turns, and in N when it slides. */
export interface Effort {
  needs: number;
  gives: number;
  /**
   * False when a friction or an efficiency is not known, and then it needs at
   * least this much. Also when only the gears' own friction holds the load.
   */
  sure: boolean;
  /** What it needs when each piece is as heavy as its record allows. Absent when that is no more. */
  needs_most?: number;
  /** It holds a load, or lets it down, that would push it back if its gears had no friction. */
  gears_hold?: true;
  /** It lets a load down that is too heavy for it to hold back. `needs` is then what would hold it back. */
  runs_away?: true;
  /** It wants to move and cannot. */
  stalled: boolean;
}

/** Something that moves a joint. Positions are its own, in degrees, or in mm when it slides. */
export interface Motor {
  readonly position: number;
  /** Where it would be after `seconds` with nothing in its way. The load is undefined when nobody knows it. */
  aim(seconds: number, load: Load | undefined): number;
  /** How it copes, once it is known. */
  readonly effort?: Effort | undefined;
  /** Where it got to. */
  put(position: number): void;
}

/** Talks on an I2C bus. */
export interface I2cDevice {
  readonly address: number | undefined;
  readonly pins: { data: string; clock: string };
  start(write: boolean): void;
  /** False refuses the byte. */
  write(byte: number): boolean;
  read(): number;
}

/** Listens on the wires of SPI. It gets whole bytes, because a bit at a time would take too long. */
export interface SpiDevice {
  /** No select when it listens all the time. */
  readonly pins: { data: string; clock: string; select?: string; reply?: string };
  /** What it sends back while the last byte goes in, when it has a pin to answer on. */
  write(bytes: Uint8Array): number | void;
  /** So many bytes went past it and no other part took them: it was not chosen, or they went over other wires. */
  missed(why: "not_chosen" | "other_wires", count: number): void;
}

export type DriverOutput = "forward" | "backward" | "stopped" | "off" | "unknown";

export type Reading =
  | { kind: "switch"; closed: boolean }
  | {
      kind: "light";
      colour?: string;
      amps?: number;
      average_amps?: number;
      lit: "yes" | "no" | "unknown";
      share?: number;
    }
  | { kind: "resistor"; amps?: number }
  | { kind: "transistor"; on: boolean }
  | { kind: "dial"; share: number; volts?: number }
  /** How much of what it senses a run gives it, from 0 to 1. */
  | { kind: "sensor"; share: number; volts?: number }
  | { kind: "joystick"; x: number; y: number; pressed: boolean }
  /** `turns` is how far it is from where it started, clockwise, from 0 to 1. */
  | { kind: "endless_knob"; turns: number; pressed: boolean }
  | {
      kind: "servo";
      position: number;
      target?: number;
      pulse_seconds?: number;
      /** Unknown when the record does not say how long it waits for a pulse. */
      signal: "none" | "present" | "lost" | "unknown";
      /** In degrees or mm a second. Absent when its load is not known. */
      speed?: number;
      amps?: number;
      effort?: Effort;
    }
  | { kind: "motor"; position: number; speed?: number; volts?: number; amps?: number; effort?: Effort }
  | { kind: "driver"; output: DriverOutput; second?: DriverOutput }
  /** What a distance sensor has in front of it. `by_hand` when a person set it. */
  | { kind: "distance"; cm: number; by_hand: boolean }
  | { kind: "power"; closed: boolean }
  | { kind: "obstacle"; closed: boolean }
  /** `hz` is 0 when it is quiet. */
  | { kind: "sound"; hz: number }
  /** What a part with its own code says about itself. */
  | { kind: "text"; text: string }
  | {
      kind: "characters";
      on: boolean;
      backlight: boolean;
      rows: string[];
      /** The eight letters that a sketch can draw, each eight rows of five dots. */
      drawn: number[][];
    }
  | {
      kind: "pixels";
      on: boolean;
      width: number;
      height: number;
      /** One byte for eight pixels, left to right and top to bottom, with the first pixel in the highest bit. */
      bits: Uint8Array;
    }
  | {
      kind: "colours";
      on: boolean;
      width: number;
      height: number;
      /** Red, green, blue and 255 for each pixel, left to right and top to bottom. Empty when the screen is off. */
      rgba: Uint8ClampedArray;
    };

export interface PartRun {
  /** Hears what another part sent by radio. */
  receive?(text: string): void;
  /** The voltage on one of its pins, or the current through it, may have changed. */
  changed?(): void;
  /** Once every simulated millisecond. */
  tick?(seconds: number): void;
  input?(input: Input): void;
  readonly motor?: Motor;
  readonly i2c?: I2cDevice;
  readonly spi?: SpiDevice;
  /** Lets go of what it holds outside the twin. */
  close?(): void;
  read(): Reading;
}

export interface PartModel {
  /** The value of `twin_model` in a part's record. */
  readonly name: string;
  /** The ids that the part's pins must have. */
  readonly pins: readonly string[];
  /** Those of them that it sets. The record must mark them as outputs. */
  readonly outputs?: readonly string[];
  /** The names it reads from the part's `settings`, with what each one means. */
  readonly settings: Readonly<Record<string, string>>;
  /** The settings that a part's record may leave out. */
  readonly optional?: readonly string[];
  /** The unit of each setting that is measured. */
  readonly units?: Readonly<Record<string, Unit>>;
  /** Pairs of pins that it can join with no resistance between them. */
  readonly closes?: readonly (readonly [string, string])[];
  /** How it works out its currents, and what it leaves out. The app shows this. */
  readonly currents: string;
  readonly leavesOut: readonly string[];
  start(around: Surroundings): PartRun;
}
