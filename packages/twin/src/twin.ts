// One run of the digital twin: the chip, the circuit, the parts, the joints and the contacts, step by step.

import type { Input, InstanceId, JointId, PartId, PinAt, Project, Simulation } from "@openform/contracts";
import type { Chip } from "./chip.ts";
import { type Island, islands, type Source } from "./circuit.ts";
import { type Closeness, Contacts, type Shapes, type Touch } from "./contact.ts";
import { ARENA_MM, Vehicle, wheelRadius } from "./drive.ts";
import { Esp32, isEspModel } from "./esp32-s3.ts";
import { checkFigures } from "./figures.ts";
import { lineKind, linesOf } from "./lines.ts";
import { type Load, Loads, nextSpeed, PER_DEGREE, type Weights } from "./load.ts";
import { adrift, Loose, loosePieces } from "./loose.ts";
import { Mechanism } from "./motion.ts";
import { boardOf, modelOf } from "./parts/index.ts";
import type { Effort, I2cDevice, Motor, PartRun, Reading, SpiDevice, Surroundings } from "./parts/model.ts";
import type { PhoneNow } from "./phone.ts";
import { type LineNow, Physics } from "./physics.ts";
import { Pico } from "./pico.ts";
import { type Problem, Problems } from "./problems.ts";
import { Snags } from "./snag.ts";
import { add, type Pose, after as placedAfter, type Turn, turnBy, type Vector } from "./space.ts";
import { type Bending, type Standing, Structure } from "./structure.ts";
import { Uno } from "./uno.ts";
import type { UsbNow } from "./usb.ts";
import { inAmps, inStrength, inVolts, known, pinKey, range } from "./values.ts";
import {
  checkWiring,
  type Eaters,
  LOWEST_VOLTS,
  list,
  readWiring,
  tooLow,
  unknownGive,
  unknownMost,
  type Wiring,
} from "./wiring.ts";

/** The parts and joints move this many times a simulated second. The chip runs every instruction in between. */
const TICKS_PER_SECOND = 1000;
/** Less than this into a supply is not worth a warning. */
const LEAST_BACK_AMPS = 1e-3;
/** How long something odd must last before it is a problem. Every pin floats while a board starts. */
const LASTING_SECONDS = 0.05;
/** A motor that sets off draws its stall current for a moment, which a driver chip takes. */
const SURGE_SECONDS = 0.1;
/** A sketch that looks at a grid of keys drives each row for a moment and lets go. Nothing reads a row in between. */
const ROW_SECONDS = 1;
const MOST_SERIAL = 64 * 1024;

export interface Setup {
  project: Project;
  /** What to run. Its inputs are given at their times. */
  simulation: Simulation;
  /** The built firmware of each board: the text of a `.hex` file, or the bytes of a `.bin`. */
  firmware: Record<InstanceId, string | Uint8Array>;
  /** The solids of each part, by part id. A part without any is not checked for contact. */
  shapes?: Shapes;
  /**
   * How far those solids are from the real part, by part id. Where it is missing,
   * the run says that the part's contacts are not sure.
   */
  closeness?: Record<PartId, Closeness>;
  /** The tensile strength of each part's material in MPa, by part id. */
  strengths?: Record<PartId, number>;
  /** What each part weighs, by part id. Without it, only the figures that a user supplied in the record count. */
  weights?: Weights;
}

export interface JointNow {
  /** In degrees or mm. */
  position: number;
  /** Why it is not where its motor would put it. */
  held_by?: { by: "its_stop" } | { by: "contact"; with: [string, string] };
}

export interface Checked {
  requirement_id: string;
  at_seconds: number;
  met: boolean;
  /** What was looked at and what it read, in words. */
  found: string;
}

/** Whether one check of a run is met by what the piece read, or by what the board printed. */
export function checked(
  check: NonNullable<Simulation["checks"]>[number],
  reading: Reading | undefined,
  printed: string,
  name = check.instance_id,
): Checked {
  const { requirement_id, at_seconds, instance_id, field, equals, min, max, contains } = check;
  const now: unknown = instance_id ? (reading as Record<string, unknown> | undefined)?.[field ?? ""] : printed;
  // A light that openform cannot judge is neither on nor off.
  const met =
    now !== undefined &&
    now !== "unknown" &&
    (equals === undefined || now === equals) &&
    (min === undefined || (typeof now === "number" && now >= min)) &&
    (max === undefined || (typeof now === "number" && now <= max)) &&
    (contains === undefined || (Array.isArray(now) ? now : [now]).some((t) => String(t).includes(contains)));
  const wanted = [
    equals !== undefined && `${JSON.stringify(equals)}`,
    min !== undefined && `at least ${min}`,
    max !== undefined && `at most ${max}`,
    contains !== undefined && `with "${contains}"`,
  ].filter(Boolean);
  const read = instance_id
    ? `${name} ${field} was ${now === undefined ? "not there" : JSON.stringify(typeof now === "number" ? Number(now.toFixed(3)) : now)}`
    : `The board ${met ? "printed" : "did not print"} it`;
  return { requirement_id, at_seconds, met, found: `At ${at_seconds} s, ${read} (wanted ${wanted.join(", ")}).` };
}

/** Everything a screen needs to draw one moment. It is always a simulation, never a real board. */
export interface Frame {
  simulated: true;
  seconds: number;
  /** Whether anything moved in the last twentieth of a simulated second. */
  moving: boolean;
  /** Every placed piece, in the product's space. */
  places: Record<InstanceId, { at_mm: Vector; turn: Turn }>;
  joints: Record<JointId, JointNow>;
  /** Set for a product with wheels: the walled square floor that it drives on, centred where it started. */
  arena_mm?: number;
  /** How a product that drives has moved from where it started. The places already have it. */
  driven?: { at: Vector; turn: Turn };
  readings: Record<InstanceId, Reading>;
  /** Rubber bands, strings and springs. */
  lines?: Record<InstanceId, LineNow>;
  /** Loose pieces: how far each has gone, and how much of that is up. */
  fallen?: Record<InstanceId, { moved_mm: number; rose_mm: number }>;
  /** Whether it stays on its foot, when its weights and shapes are known. */
  standing?: Standing;
  /** What bends each made part where it is joined. */
  bending?: Record<JointId, Bending>;
  /** What the board printed. Only the end is kept, and `dropped` counts the letters before it. */
  serial: { text: string; dropped: number };
  /** What a computer on the board's USB cable got from it, once the board is a USB device such as a keyboard. */
  usb?: UsbNow;
  /** The phone, once the board has a Wi-Fi network of its own. */
  phone?: PhoneNow;
  problems: Problem[];
  /** What was seen at the run's checks, so far. Absent when somebody stepped in by hand. */
  checks?: Checked[];
  touches: Touch[];
  /**
   * Pieces without a shape or a place, or with a shape that is too far from the
   * real one. Never say of these that they touch nothing: nobody knows.
   */
  contact_unsure: InstanceId[];
  /** What this run leaves out or could not check, in plain words. Show it wherever a result is shown. */
  limits: string[];
  /** The figures behind this run that are only somebody's estimate, such as "The mass of arm". */
  estimates: string[];
}

const ALWAYS_LEFT_OUT = [
  "Each motor feels the weight, friction and inertia of what it moves. What pieces do to each other when they touch, and the jolts that one joint gives another, are left out.",
  "A loose piece falls, is pushed by the others and pushes nothing back. A piece that a wire or a joint holds does not fall, and only a line can break.",
  "Two pieces that never move against each other are not compared, so one that stands inside the other is not noticed.",
  "The board gets its power over USB.",
  "A wire is taken to be cut 15% longer than its way as built, and not to sag or be pushed aside.",
  "Power taken from a board's signal pins is not added to power taken from its 5 V pin, so the two together are not checked.",
];

/** What is wrong with a motor. The last three do not stop it here, and could stop a real one. */
type Stuck = "blocked" | "weak" | "runs_away" | "gears_hold" | "may_stall";

interface Running {
  id: InstanceId;
  run: PartRun;
  /** The joints it drives, with how. */
  drives: { joint: JointId; ratio: number; offset: number }[];
}

export class Twin {
  readonly #project: Project;
  readonly #simulation: Simulation;
  readonly #chip: Chip | undefined;
  readonly #board: InstanceId | undefined;
  readonly #wiring: Wiring;
  readonly #problems = new Problems();
  readonly #limits = new Set(ALWAYS_LEFT_OUT);
  readonly #mechanism: Mechanism;
  readonly #vehicle: Vehicle;
  readonly #contacts: Contacts;
  readonly #loads: Loads;
  readonly #snags: Snags;
  readonly #physics: Physics;
  readonly #structure: Structure;
  readonly #fallers: InstanceId[];
  readonly #loose: Loose | undefined;
  /** How fast each joint that nothing drives swings, in degrees or mm each second. */
  readonly #swinging = new Map<JointId, number>();
  /** The joints that carry a wheel. */
  readonly #wheels: ReadonlySet<JointId>;
  /** When the wires were last looked at. */
  #snagged = 0;
  readonly #estimates: string[];
  /** Motors that want to move and cannot. */
  readonly #stuck = new Map<InstanceId, { why: Stuck; since: number; seen: number; problem?: string }>();
  readonly #parts: Running[] = [];
  readonly #listening: { device: SpiDevice; id: InstanceId }[] = [];
  readonly #devices: { device: I2cDevice; id: InstanceId; name: string }[] = [];

  readonly #sources = new Map<string, Source & { at: PinAt }>();
  readonly #islands: Island[];
  readonly #islandsOf = new Map<number, Island[]>();
  readonly #listeners = new Map<Island, Set<PartRun>>();
  readonly #dirty = new Set<Island>();
  #settling = false;
  /** Problems that a circuit has now, to end them when they go. */
  readonly #active = new Map<Island, Set<string>>();
  /** The current that each supply or pin gives into each part of the circuit. */
  readonly #given = new Map<Island, Map<string, number | undefined>>();
  /** What each supply feeds at worst, besides its circuit. */
  readonly #eaters: Map<number, Eaters>;
  /** Pins that a voltage can break, on wires that no supply holds. */
  readonly #delicate = new Map<Island, { at: PinAt; net: number }[]>();
  /** Problems that the wiring has before anything runs. They stay. */
  readonly #lasting: Set<string>;
  /** Pins that the sketch measured while nothing set their voltage, with the problem. */
  readonly #measured = new Map<string, string>();
  readonly #limitProblems = new Map<string, string>();
  /** Driver outputs that give more than their figure, and since when. */
  readonly #surges = new Map<string, { since: number; island: Island; at: PinAt; what: string }>();
  /** When the sketch last drove each pin. */
  readonly #drove = new Map<string, number>();
  readonly #odd = new Map<string, { since: number; problem?: string }>();

  readonly #serial: { text: string; dropped: number } = { text: "", dropped: 0 };
  readonly #decoder = new TextDecoder();
  readonly #held = new Map<JointId, NonNullable<JointNow["held_by"]>>();
  #ticks = 0;
  #air: { from: InstanceId; text: string }[] = [];
  #now = 0;
  #lastMove = Number.NEGATIVE_INFINITY;
  /** The inputs of the simulation that have not come yet. */
  readonly #ahead: Simulation["inputs"];
  readonly #givenInputs: Simulation["inputs"] = [];
  /** The checks that have not come yet, in order of time, and what was seen at those that have. */
  readonly #unseen: NonNullable<Simulation["checks"]>;
  readonly #seen: Checked[] = [];
  readonly #names: Map<string, string>;
  /** Words of checks that the board printed and that are no longer kept. */
  readonly #printed = new Set<string>();
  /** Set once a person or a talk did something that the run does not say, so it is not the saved run any more. */
  #stepped_in = false;
  #off = false;

  /** Call `loadContact` once before the first. It throws with a plain message when the run cannot start. */
  constructor({ project, simulation, firmware, shapes = {}, closeness = {}, weights = {}, strengths = {} }: Setup) {
    this.#project = project;
    this.#simulation = simulation;
    this.#ahead = [...simulation.inputs];
    this.#names = new Map(project.instances.map((i) => [i.id, i.name]));
    this.#unseen = [...(simulation.checks ?? [])].sort((a, b) => a.at_seconds - b.at_seconds);
    if (simulation.boards.length > 1) {
      throw new Error("This run has more than one board, and the twin can run only one at a time for now.");
    }
    this.#board = simulation.boards[0]?.instance_id;
    this.#estimates = checkFigures(project, weights);
    const wiring = readWiring(project, this.#board);
    this.#wiring = wiring;
    if (this.#board !== undefined) {
      const board = wiring.pieces.get(this.#board);
      if (!board) throw new Error(`This run names a board "${this.#board}", and the project has no such piece.`);
      const kind = boardOf(board.part);
      if (!kind) {
        throw new Error(
          `The twin can only run an Arduino Uno, a Nano, an ESP32-S3, an ESP32-C3 or a Raspberry Pi Pico, and ${board.instance.name} is not marked as one.`,
        );
      }
      const built = firmware[this.#board];
      if (built === undefined)
        throw new Error(`There is no built firmware for ${board.instance.name}. Build the sketch first.`);
      if ((typeof built === "string") !== (kind.file === ".hex"))
        throw new Error(`The firmware of ${board.instance.name} is for another board. ${kind.todo}`);
      const model = board.part.twin_model;
      this.#chip =
        typeof built === "string" ? new Uno(built) : isEspModel(model) ? new Esp32(model, built) : new Pico(built);
    }
    const chip = this.#chip;
    const checked = chip &&
      this.#board !== undefined && { id: this.#board, pins: chip.pins, mostVolts: chip.levels.mostVolts };
    this.#eaters = checkWiring(project, wiring, checked || undefined, this.#problems, this.#limits);
    this.#lasting = this.#problems.keys();

    for (const [net, rail] of wiring.rails) {
      const key = `rail ${net}`;
      this.#sources.set(key, { key, net, volts: rail.volts, ohms: 0, on: true, strong: true, at: rail.at });
    }
    if (chip && this.#board !== undefined) {
      const listed = new Set(wiring.pieces.get(this.#board)?.part.pins.map((p) => p.id));
      for (const pin of chip.pins) {
        if (!listed.has(pin)) continue;
        this.#addSource({ instance_id: this.#board, pin_id: pin });
      }
    }

    // The parts add their elements while they start, so the circuit is cut up after that.
    const elements: Parameters<typeof islands>[0][number][] = [];
    const starting: { id: InstanceId; run: PartRun }[] = [];
    for (const { instance, part } of wiring.pieces.values()) {
      const model = instance.id === this.#board || lineKind(part) ? undefined : modelOf(part);
      if (!model) continue;
      const run = model.start(this.#surroundings(instance.id, elements));
      starting.push({ id: instance.id, run });
      for (const text of model.leavesOut) this.#limits.add(`${part.name}: ${text}`);
    }
    this.#islands = islands(elements, [...this.#sources.values()]);
    for (const island of this.#islands) {
      for (const net of island.nets) {
        // A supply's wire is in every island that touches it, and never changes. Its home comes first.
        const mine = this.#islandsOf.get(net) ?? [];
        mine.push(island);
        this.#islandsOf.set(net, mine);
      }
      this.#dirty.add(island);
    }
    for (const { instance, part } of wiring.pieces.values()) {
      for (const p of part.pins) {
        if (p.role !== "input" && p.role !== "input_or_output" && p.role !== "supply") continue;
        const at = { instance_id: instance.id, pin_id: p.id };
        const net = wiring.net(at);
        const home = wiring.rails.has(net) ? undefined : this.#islandsOf.get(net)?.[0];
        if (home) this.#delicate.set(home, [...(this.#delicate.get(home) ?? []), { at, net }]);
      }
    }
    for (const { id, run } of starting) {
      for (const pin of wiring.pieces.get(id)?.part.pins ?? []) {
        for (const island of this.#islandsOf.get(wiring.net({ instance_id: id, pin_id: pin.id })) ?? []) {
          const mine = this.#listeners.get(island) ?? new Set();
          mine.add(run);
          this.#listeners.set(island, mine);
        }
      }
    }

    this.#mechanism = new Mechanism(project, simulation.start, this.#limits);
    const up = simulation.up ?? project.manifest.up;
    this.#vehicle = new Vehicle(project, this.#mechanism, up);
    this.#wheels = new Set(project.joints.filter((j) => wheelRadius(project, j.child)).map((j) => j.id));
    if (this.#vehicle.drives) {
      this.#limits.add(
        "Its wheels never slip on the floor, and only a wall stops it: pushing on one does not load its motors. Turning, its wheels do not scrub as hard as real ones.",
      );
    }
    const lines = linesOf(project, this.#mechanism, weights, this.#limits);
    this.#fallers = loosePieces(project, shapes);
    const floating = adrift(project);
    if (floating.length) {
      this.#problems.begin(
        0,
        "unsupported",
        `${floating.map((id) => this.#names.get(id)).join(", ")} ${floating.length > 1 ? "are" : "is"} joined to nothing that is held, so ${floating.length > 1 ? "they float" : "it floats"} here and would fall on a desk. Join ${floating.length > 1 ? "them" : "it"} to the rest.`,
      );
    }
    this.#loose =
      this.#fallers.length || lines.some((l) => l.letsGo)
        ? new Loose(project, this.#mechanism, shapes, weights, this.#fallers, up, this.#limits)
        : undefined;
    this.#physics = new Physics(this.#mechanism, lines, this.#loose, (id) => this.#where(id), this.#problems);
    this.#structure = new Structure(
      project,
      this.#mechanism,
      // In the product's own space: a product that drives takes its foot with it.
      (id) => this.#mechanism.pose(id),
      shapes,
      weights,
      strengths,
      new Set(this.#fallers),
      up,
      this.#problems,
      this.#limits,
    );
    this.#loads = new Loads(
      project,
      this.#mechanism,
      weights,
      up,
      this.#limits,
      (joint) => this.#physics.hold(joint),
      this.#structure.added,
      this.#vehicle.motors,
    );
    this.#snags = new Snags(project, this.#mechanism, shapes, this.#problems, up);
    this.#structure.pulls = () => this.#physics.pulls();
    // Loose pieces are moved by the physics, so contact leaves them to it.
    const fallers = new Set(this.#fallers);
    const standing = [...wiring.pieces.values()].filter(
      ({ instance }) => !fallers.has(instance.id) && !instance.strung,
    );
    const listed = standing.map(({ instance, part }) => ({
      id: instance.id,
      name: instance.name,
      part: part.id,
    }));
    this.#contacts = new Contacts(this.#mechanism, listed, shapes, closeness, simulation.contact, this.#limits);
    for (const { id, run } of starting) {
      const drives = [...this.#mechanism.joints].flatMap((joint) =>
        joint.driven_by?.motor === id
          ? [{ joint: joint.id, ratio: joint.driven_by.ratio, offset: joint.driven_by.offset }]
          : [],
      );
      const [first] = drives;
      if (first && run.motor) run.motor.put((this.#mechanism.position(first.joint) - first.offset) / first.ratio);
      this.#parts.push({ id, run, drives });
      if (run.spi) this.#listening.push({ device: run.spi, id });
      if (run.i2c) this.#devices.push({ device: run.i2c, id, name: wiring.pieces.get(id)?.instance.name ?? id });
    }
    for (const joint of this.#mechanism.joints) {
      const motor = joint.driven_by?.motor;
      if (motor !== undefined && !starting.some((s) => s.id === motor && s.run.motor)) {
        this.#limits.add(
          `${wiring.pieces.get(motor)?.instance.name ?? motor} is not simulated, so ${joint.name} does not move by itself.`,
        );
      }
    }
    this.#checkAddresses();

    if (chip) {
      chip.onDrive = (pin) => this.#onDrive(pin);
      chip.onSerial = (byte) => this.#print(byte);
      chip.onAnalogRead = (pin) => this.#onAnalogRead(pin);
      chip.bus = this.#bus(chip);
      chip.spi = this.#spi();
    }
    this.#settle();
  }

  /** Lets go of the sandboxes of parts with their own code. The twin is not used after it. */
  close() {
    this.#physics.free();
    for (const { run } of this.#parts) run.close?.();
  }

  get seconds() {
    return this.#now;
  }

  /** Runs until this moment of simulated time. It gives the same result however the way there is cut up. */
  runTo(seconds: number) {
    while (this.#now < seconds) {
      const tick = (this.#ticks + 1) / TICKS_PER_SECOND;
      const input = this.#ahead[0]?.at_seconds ?? Number.POSITIVE_INFINITY;
      const check = this.#unseen[0]?.at_seconds ?? Number.POSITIVE_INFINITY;
      const next = Math.min(seconds, tick, Math.max(input, this.#now), Math.max(check, this.#now));
      this.#chip?.runTo(next);
      this.#now = next;
      if (next === tick) this.#tick();
      this.#giveDue();
      this.#checkDue();
    }
    this.#giveDue();
    this.#checkDue();
  }

  #checkDue() {
    while ((this.#unseen[0]?.at_seconds ?? Number.POSITIVE_INFINITY) <= this.#now) {
      const check = this.#unseen.shift() as NonNullable<Simulation["checks"]>[number];
      const part = this.#parts.find((p) => p.id === check.instance_id);
      const name = this.#names.get(check.instance_id ?? "");
      const gone = this.#printed.has(check.contains ?? "") ? check.contains : "";
      const printed = `${gone}\n${this.#serial.text}`;
      const id = check.instance_id ?? "";
      // A band, a string or a loose piece is read where it is, as a part with no pins.
      const reading =
        part?.run.read() ?? ((this.#physics.frame()[id] ?? this.#loose?.travelled(id)) as Reading | undefined);
      this.#seen.push(checked(check, check.instance_id ? reading : undefined, printed, name));
    }
  }

  /** Where a joint is now, in degrees or mm. */
  position(joint: JointId): number {
    return this.#mechanism.position(joint);
  }

  /** Something that a person does now. It is kept, so that a saved run repeats it. */
  give(input: Input, scripted = false) {
    const { instance } = this.#target(input);
    if (input.input === "serial") {
      if (instance !== this.#board) throw new Error("Only a board with firmware can receive text.");
      this.#chip?.sendSerial(input.text);
    } else if (input.input === "join_wifi" || input.input === "web_request") {
      const phone = instance === this.#board ? this.#chip?.phone : undefined;
      if (!phone) throw new Error("Only a board with a radio has a phone to use it with.");
      if (input.input === "join_wifi") phone.join(input.password);
      else phone.open(input.method, input.path, input.body);
    } else if (input.input === "weigh") {
      this.#structure.added.set(input.instance_id, input.grams / 1000);
      this.#loose?.weigh(input.instance_id, input.grams / 1000);
      this.#structure.check(this.#now);
    } else if (input.input === "move_joint") {
      this.#moveByHand(input.joint.joint_id, input.joint.position);
    } else {
      this.#parts.find((p) => p.id === instance)?.run.input?.(input);
    }
    // A stick, button or dial that somebody takes hold of is theirs: the run's script lets go of it.
    if (!scripted && (input.input === "dial" || input.input === "press" || input.input === "let_go")) {
      for (let n = this.#ahead.length - 1; n >= 0; n--) {
        const later = this.#ahead[n]?.input;
        if (later && "instance_id" in later && later.instance_id === instance) this.#ahead.splice(n, 1);
      }
    }
    this.#stepped_in = true;
    // Only now, because a refused input must not end up in the saved run.
    this.#givenInputs.push({ at_seconds: this.#now, input });
    this.#settle();
  }

  /** This run up to now, as a record that gives the same result again. */
  save(id: string, name: string): Simulation {
    if (this.#now <= 0) throw new Error("Nothing has run yet, so there is nothing to save.");
    // What was done by hand is new, so what the old run had to show is not asked of it.
    const { checks: _, ...simulation } = structuredClone(this.#simulation);
    return {
      ...simulation,
      id,
      name,
      inputs: structuredClone(this.#givenInputs),
      seconds: this.#now,
    };
  }

  frame(): Frame {
    const places: Frame["places"] = {};
    for (const id of this.#mechanism.placed()) {
      const now = this.#where(id);
      if (!now) continue;
      places[id] = { at_mm: now.at, turn: now.turn };
    }
    const joints: Frame["joints"] = {};
    for (const joint of this.#mechanism.joints) {
      const held = this.#held.get(joint.id);
      joints[joint.id] = { position: this.#mechanism.position(joint.id), ...(held && { held_by: held }) };
    }
    const usb = this.#chip?.usb?.now();
    const phone = this.#chip?.phone?.now();
    return {
      simulated: true,
      seconds: this.#now,
      moving: this.#now - this.#lastMove < LASTING_SECONDS,
      places,
      joints,
      lines: this.#physics.frame(),
      ...(this.#structure.standing && { standing: this.#structure.standing }),
      bending: { ...this.#structure.bending },
      fallen: Object.fromEntries(this.#fallers.map((id) => [id, this.#loose!.travelled(id)!])),
      ...(this.#vehicle.drives && { arena_mm: ARENA_MM, driven: this.#vehicle.pose }),
      readings: Object.fromEntries(this.#parts.map(({ id, run }) => [id, run.read()])),
      serial: { ...this.#serial },
      ...(usb && { usb }),
      ...(phone && { phone }),
      problems: this.#problems.list(),
      ...(!this.#stepped_in && this.#seen.length && { checks: [...this.#seen] }),
      touches: this.#contacts.touches(),
      contact_unsure: [...this.#contacts.unsure],
      limits: [...new Set([...this.#limits, ...(this.#chip?.leavesOut() ?? [])])],
      estimates: [...this.#estimates],
    };
  }

  // The circuit --------------------------------------------------------------

  #addSource(at: PinAt) {
    const key = pinKey(at);
    const source = { key, net: this.#wiring.net(at), volts: 0, ohms: 0, on: false, strong: false, at };
    this.#sources.set(key, source);
    return source;
  }

  #surroundings(id: InstanceId, elements: Parameters<typeof islands>[0][number][]): Surroundings {
    const piece = this.#wiring.pieces.get(id);
    if (!piece) throw new Error(`There is no piece "${id}".`);
    const wiring = this.#wiring;
    const at = (pin: string) => ({ instance_id: id, pin_id: pin });
    const net = (pin: string) => wiring.net(at(pin));
    const home = new Map<object, Island | undefined>();
    const islandOf = (element: Parameters<typeof islands>[0][number]) => {
      if (!home.has(element))
        home.set(
          element,
          this.#islands.find((i) => i.elements.includes(element)),
        );
      return home.get(element);
    };
    const powered = wiring.powered(id);
    const off = () => this.#off;
    // An output of a part may be set from inside, so each one is a source that starts switched off.
    for (const pin of piece.part.pins) if (pin.role === "output") this.#addSource(at(pin.id));
    const now = () => this.#clock();
    return {
      part: piece.part,
      name: piece.instance.name,
      pinName: (pin) => wiring.name(at(pin)),
      get seconds() {
        return now();
      },
      get powered() {
        return off() ? false : powered;
      },
      power: (on) => this.#power(on),
      net,
      volts: (pin) => this.#volts(net(pin)),
      held: (pin) =>
        wiring.rails.has(net(pin)) || (this.#islandsOf.get(net(pin))?.[0]?.solution.holds(net(pin)) ?? false),
      add: (element) => {
        elements.push(element);
        return element;
      },
      hold: (pin, volts) => {
        const source = this.#sources.get(pinKey(at(pin)));
        if (!source) throw new Error(`${wiring.name(at(pin))} is not marked as an output, so its part cannot set it.`);
        source.on = volts !== undefined;
        source.volts = volts ?? 0;
        this.#touch(source.net);
      },
      change: (what) => {
        what();
        for (const element of elements) {
          if (element.kind !== "light" && piece.part.pins.some((p) => net(p.id) === element.a)) this.#touch(element.a);
          if (element.kind !== "light" && piece.part.pins.some((p) => net(p.id) === element.b)) this.#touch(element.b);
        }
        this.#settle();
      },
      after:
        this.#chip?.after &&
        ((seconds, what) => {
          this.#chip?.after?.(seconds, () => {
            what();
            this.#settle();
          });
        }),
      transmit: (text) => {
        if (!off() && powered === true && this.#air.length < 64) this.#air.push({ from: id, text });
      },
      wallAhead: (look) => {
        const pose = this.#vehicle.drives ? this.#mechanism.pose(id) : undefined;
        return pose && this.#vehicle.toWall(add(pose.at, turnBy(pose.turn, look)), turnBy(pose.turn, look));
      },
      amps: (element) => islandOf(element)?.solution.amps(element),
      closed: (element) => islandOf(element)?.solution.closed(element) ?? false,
      problem: (kind, text, pins = []) => this.#problems.begin(now(), kind, text, pins.map(at)),
      solved: (problem) => {
        if (problem !== undefined) this.#problems.end(now(), problem);
      },
      unsure: (text) => this.#limits.add(text),
    };
  }

  /** Inside a step, the chip's own clock is the time. */
  #clock() {
    return Math.max(this.#now, this.#chip?.seconds ?? 0);
  }

  #volts(net: number): ReturnType<Island["solution"]["net"]> {
    const rail = this.#wiring.rails.get(net);
    if (rail && this.#off) return { state: "known", volts: 0 };
    if (rail) return Number.isNaN(rail.volts) ? { state: "unknown" } : { state: "known", volts: rail.volts };
    return this.#islandsOf.get(net)?.[0]?.solution.net(net) ?? { state: "floating" };
  }

  #touch(net: number) {
    for (const island of this.#islandsOf.get(net) ?? []) this.#dirty.add(island);
  }

  /** A switch in the battery's lead cuts every supply, and the board starts afresh when it is back. */
  #power(on: boolean) {
    if (on !== this.#off) return;
    this.#off = !on;
    for (const [net, rail] of this.#wiring.rails) {
      const source = this.#sources.get(`rail ${net}`);
      if (source) source.volts = on ? rail.volts : 0;
      this.#touch(net);
    }
    this.#chip?.power?.(on);
    this.#settle();
  }

  #onDrive(pin: string) {
    const chip = this.#chip;
    if (!chip || this.#board === undefined) return;
    const source = this.#sources.get(pinKey({ instance_id: this.#board, pin_id: pin }));
    const drive = chip.drive(pin);
    if (!source) {
      if (drive === "high") {
        const board = this.#wiring.pieces.get(this.#board)?.instance.name;
        this.#limits.add(
          `The firmware uses pin "${pin}", which the record of ${board} does not list, so nothing can be joined to it.`,
        );
      }
      return;
    }
    if (drive === "high" || drive === "low") this.#drove.set(pin, this.#now);
    source.on = drive !== "off";
    source.volts = drive === "low" || drive === "pulled_down" ? 0 : chip.levels.supply;
    source.ohms =
      drive === "pulled_up" ? chip.levels.pullUpOhms : drive === "pulled_down" ? (chip.levels.pullDownOhms ?? 0) : 0;
    this.#touch(source.net);
    this.#settle();
  }

  /** The converter always gives a number, also when the pin has no voltage of its own. */
  #onAnalogRead(pin: string) {
    if (this.#board === undefined) return;
    const at = { instance_id: this.#board, pin_id: pin };
    const { state } = this.#volts(this.#wiring.net(at));
    const old = this.#measured.get(pin);
    if (state === "known") {
      if (old !== undefined) this.#problems.end(this.#clock(), old);
      this.#measured.delete(pin);
      return;
    }
    const name = this.#wiring.name(at);
    const [kind, text] =
      state === "floating"
        ? ([
            "floating",
            `The sketch measures ${name}, and nothing sets its voltage. A real board reads chance there.`,
          ] as const)
        : ([
            "unknown_value",
            `The sketch measures ${name}, and its voltage is not known. What it reads here means nothing.`,
          ] as const);
    this.#measured.set(pin, this.#problems.begin(this.#clock(), kind, text, [at]));
  }

  /** Works the circuit out again wherever something changed, until nothing changes any more. */
  #settle() {
    if (this.#settling) return;
    this.#settling = true;
    let rounds = 0;
    for (const island of this.#dirty) {
      this.#dirty.delete(island);
      if (++rounds > 1000) {
        this.#problems.begin(
          this.#clock(),
          "not_simulated",
          "Two parts keep switching each other without end, and the twin cannot follow that.",
        );
        this.#dirty.clear();
        break;
      }
      if (!island.update()) continue;
      this.#tellChip(island);
      this.#checkIsland(island);
      for (const run of this.#listeners.get(island) ?? []) run.changed?.();
    }
    this.#settling = false;
  }

  #tellChip(island: Island) {
    const chip = this.#chip;
    if (!chip) return;
    for (const source of island.sources) {
      const { at } = source as Source & { at: PinAt };
      if (source.strong || at.instance_id !== this.#board) continue;
      const { volts } = this.#volts(source.net);
      chip.setVolts(at.pin_id, volts);
    }
  }

  #checkIsland(island: Island) {
    const { name, pin, pieces } = this.#wiring;
    const seconds = this.#clock();
    const before = this.#active.get(island) ?? new Set<string>();
    const after = new Set<string>();
    const pinOf = (source: Source) => (source as Source & { at: PinAt }).at;
    for (const [one, two] of island.solution.fights) {
      const [a, b] = [pinOf(one), pinOf(two)];
      const says = (s: Source) => (Number.isNaN(s.volts) ? "an unknown voltage" : inVolts(s.volts));
      const text =
        one.strong && two.strong
          ? `${name(a)} and ${name(b)} are joined now, and one gives ${says(one)} and the other ${says(two)}. This is a short circuit.`
          : `${name(a)} and ${name(b)} are joined, and one gives ${says(one)} while the other gives ${says(two)}. This can break them.`;
      after.add(this.#problems.begin(seconds, one.strong && two.strong ? "short" : "outputs_fight", text, [a, b]));
    }

    for (const { at, net } of this.#delicate.get(island) ?? []) {
      const found = island.solution.net(net);
      const volts = found.state === "floating" ? Math.max(0, island.solution.pulled(net) ?? 0) : found.volts;
      if (!volts) continue;
      if (volts < LOWEST_VOLTS) {
        const key = this.#problems.begin(seconds, "wrong_voltage", tooLow(name(at), volts), [at]);
        if (!this.#lasting.has(key)) after.add(key);
        continue;
      }
      const isChip = at.instance_id === this.#board && this.#chip?.pins.includes(at.pin_id);
      const most = isChip ? this.#chip?.levels.mostVolts : range(pin(at)?.volts)?.high;
      if (most === undefined) {
        this.#limits.add(unknownMost(pieces.get(at.instance_id)?.instance.name ?? "", pin(at)?.label ?? at.pin_id));
        continue;
      }
      if (volts <= most + 1e-6) continue;
      const from = island.sources
        .filter((s) => s.on && !Number.isNaN(s.volts))
        .reduce((a, b) => (b.volts > a.volts ? b : a));
      const what =
        from.volts - volts < 0.01
          ? `${name(pinOf(from))} gives ${inVolts(volts)}, which reaches ${name(at)}`
          : `${name(pinOf(from))} gives ${inVolts(from.volts)}, and ${inVolts(volts)} of it reaches ${name(at)}`;
      const text = `${what}. That takes ${inVolts(most)} at most, and this can break it.`;
      const key = this.#problems.begin(seconds, "wrong_voltage", text, [pinOf(from), at]);
      if (!this.#lasting.has(key)) after.add(key);
    }

    const given = new Map<string, number | undefined>();
    const over = new Set<string>();
    for (const { sources, amps } of island.solution.given) {
      const strong = sources.filter((s) => s.strong);
      // A supply is stiffer than a pin, so it gives the current when both hold one wire.
      const givers = strong.length > 0 ? strong : sources;
      for (const giver of givers) given.set(giver.key, amps === undefined ? undefined : amps / givers.length);
      if (amps === undefined) {
        for (const giver of givers) {
          this.#limits.add(`How much current goes through ${name(pinOf(giver))} is not known, so it is not checked.`);
        }
      }
      if (strong.length > 0 || amps === undefined) continue;
      const each = Math.abs(amps) / givers.length;
      for (const giver of givers) {
        const at = pinOf(giver);
        if (each === 0) continue;
        const most = known(pin(at)?.max_amps);
        if (most === undefined) this.#limits.add(unknownGive(name(at)));
        if (each > (most ?? 1e9)) {
          const what =
            each === Number.POSITIVE_INFINITY
              ? `Nothing limits the current through ${name(at)}, and it can take ${most === undefined ? "only so much" : inAmps(most)}. Add a resistor.`
              : `${name(at)} carries ${inAmps(each)}, and it can take ${inAmps(most ?? 0)}.`;
          const drives = pieces.get(at.instance_id)?.part.twin_model?.startsWith("motor-driver");
          const key = `too_much_current|${at.instance_id}/${at.pin_id}|`;
          if (drives && each !== Number.POSITIVE_INFINITY && !before.has(key)) {
            over.add(key);
            if (!this.#surges.has(key)) this.#surges.set(key, { since: seconds, island, at, what });
          } else after.add(this.#problems.begin(seconds, "too_much_current", what, [at]));
        }
      }
    }
    // shortcut: a driver that chops a stalled motor starts the count again each time, which the
    // motor's own stall report covers.
    for (const [key, surge] of this.#surges) if (surge.island === island && !over.has(key)) this.#surges.delete(key);
    this.#given.set(island, given);
    for (const key of before) if (!after.has(key)) this.#problems.end(seconds, key);
    this.#active.set(island, after);

    const total = (key: string) => {
      let sum = 0;
      for (const part of this.#given.values()) sum += part.get(key) ?? 0;
      return sum;
    };
    const together = (key: string, tooMuch: boolean, text: () => string, pins: PinAt[]) => {
      const old = this.#limitProblems.get(key);
      if (tooMuch) {
        this.#limitProblems.set(key, this.#problems.begin(seconds, "too_much_current", text(), pins));
      } else if (old !== undefined) {
        this.#problems.end(seconds, old);
        this.#limitProblems.delete(key);
      }
    };
    for (const source of island.sources) {
      const rail = source.strong ? this.#wiring.rails.get(source.net) : undefined;
      const at = rail?.from[0];
      if (!rail || !at) continue;
      const amps = total(source.key);
      const back = amps === Number.NEGATIVE_INFINITY ? "without any limit" : `of ${inAmps(-amps)}`;
      together(
        `${source.key} back`,
        amps < -LEAST_BACK_AMPS,
        () => `A current ${back} is pushed back into ${name(at)}, which can only give current. This can break it.`,
        [at],
      );
      const most = this.#wiring.strength(rail);
      const how = amps === Number.POSITIVE_INFINITY ? "without any limit" : `with ${inAmps(amps)}`;
      if (most === undefined && amps > 0) this.#limits.add(unknownGive(name(at)));
      const gives = most === undefined ? "only so much" : inAmps(most);
      const alone = amps > (most ?? 1e9);
      together(source.key, alone, () => `${name(at)} feeds its circuit ${how}, and it can give ${gives}.`, [at]);
      // The motors and screens on it too. When those are too much by themselves, the wiring check says so.
      const eaters = this.#eaters.get(source.net);
      if (!eaters || most === undefined) continue;
      together(
        `${source.key} with eaters`,
        !alone && eaters.amps <= most && amps + eaters.amps > most,
        () =>
          `${name(at)} feeds its circuit ${how}, and ${list(eaters.names)} can take ${inAmps(eaters.amps)} more at worst. It can give ${gives}. Give it a power supply of its own, and connect that supply's ground (GND) to the board's ground.`,
        [at, ...eaters.pins],
      );
    }
    if (this.#board === undefined) return;
    const board = this.#board;
    for (const limit of pieces.get(board)?.part.shared_limits ?? []) {
      let amps = 0;
      for (const id of limit.pins) amps += Math.abs(total(pinKey({ instance_id: board, pin_id: id })));
      const most = known(limit.max_amps);
      const pins = limit.pins.map((id) => ({ instance_id: board, pin_id: id }));
      if (most === undefined && amps > 0) {
        this.#limits.add(
          `${limit.name}: how much these pins of ${pieces.get(board)?.instance.name} can carry together is not known.`,
        );
      }
      const text = () => `${limit.name}: together they carry ${inAmps(amps)}, and the most is ${inAmps(most ?? 0)}.`;
      together(`shared ${limit.name}`, most !== undefined && amps > most, text, pins);
    }
  }

  /** Looks for input pins with a voltage that says nothing. */
  #checkInputs() {
    const chip = this.#chip;
    if (!chip || this.#board === undefined) return;
    const { name, pinsOn, pin } = this.#wiring;
    for (const id of chip.pins) {
      const at = { instance_id: this.#board, pin_id: id };
      const source = this.#sources.get(pinKey(at));
      if (!source) continue;
      const others = pinsOn(source.net).filter((o) => o.pin_id !== id || o.instance_id !== at.instance_id);
      if (others.length === 0) continue;
      const drive = chip.drive(id);
      const { state, volts } = this.#volts(source.net);
      const reads =
        drive !== "high" && drive !== "low" && this.#now - (this.#drove.get(id) ?? -ROW_SECONDS) >= ROW_SECONDS;
      const between =
        volts !== undefined &&
        volts > chip.levels.lowBelow &&
        volts < chip.levels.highAbove &&
        !pin(at)?.can.includes("analog_in");
      // A voltage that is too high comes through a light, and then a pull-up is no help.
      const pulled =
        state === "floating" ? this.#islandsOf.get(source.net)?.[0]?.solution.pulled(source.net) : undefined;
      const tooHigh = pulled !== undefined && pulled > chip.levels.mostVolts;
      // Without power the chip reads nothing.
      const odd = !this.#off && reads && ((state === "floating" && !tooHigh) || between);
      const seen = this.#odd.get(id);
      if (!odd) {
        if (seen?.problem !== undefined) this.#problems.end(this.#now, seen.problem);
        this.#odd.delete(id);
        continue;
      }
      if (!seen) this.#odd.set(id, { since: this.#now });
      else if (seen.problem === undefined && this.#now - seen.since >= LASTING_SECONDS) {
        const [other] = others;
        const wire = `the wire between ${name(at)} and ${other && name(other)}`;
        seen.problem = between
          ? this.#problems.begin(
              this.#now,
              "unclear_level",
              `There are ${inVolts(volts)} on ${wire}. That is neither high nor low to the chip, so what it reads is chance.`,
              [at],
            )
          : this.#problems.begin(
              this.#now,
              "floating",
              `Nothing sets the voltage on ${wire}, so what it reads is chance. In the sketch, make the pin an output or use INPUT_PULLUP, or add a resistor.`,
              [at],
            );
      }
    }
  }

  // The I2C bus --------------------------------------------------------------

  #checkAddresses() {
    for (const [index, one] of this.#devices.entries()) {
      for (const two of this.#devices.slice(index + 1)) {
        const { address } = one.device;
        if (address === undefined || address !== two.device.address) continue;
        this.#problems.begin(
          0,
          "same_address",
          `${one.name} and ${two.name} both have the I2C address 0x${address.toString(16)}, so they answer at the same time. Change one of them.`,
          [one, two].map(({ id, device }) => ({ instance_id: id, pin_id: device.pins.data })),
        );
      }
    }
  }

  #bus(chip: Chip): Chip["bus"] {
    let talking: I2cDevice[] = [];
    const { net } = this.#wiring;
    const board = this.#board as InstanceId;
    return {
      connect: (address, write, wires) => {
        const data = net({ instance_id: board, pin_id: wires.data });
        const clock = net({ instance_id: board, pin_id: wires.clock });
        // Both wires rest high, through the chip's own pull-ups or through resistors.
        const rests = [data, clock].every((n) => (this.#volts(n).volts ?? 0) >= chip.levels.highAbove);
        const onThem = this.#devices.filter(
          ({ id, device }) =>
            device.address === address &&
            this.#wiring.powered(id) === true &&
            net({ instance_id: id, pin_id: device.pins.data }) === data &&
            net({ instance_id: id, pin_id: device.pins.clock }) === clock,
        );
        talking = rests ? onThem.map((d) => d.device) : [];
        for (const device of talking) device.start(write);
        return talking.length > 0;
      },
      write: (byte) => talking.map((device) => device.write(byte)).some(Boolean),
      // Two that answer at once pull each other's ones down.
      read: () => talking.reduce((byte, device) => byte & device.read(), 0xff),
      stop: () => {
        talking = [];
      },
    };
  }

  /** A picture is a hundred thousand bytes, and an Uno sends one at a time, so what never changes is looked up once. */
  #spi(): Chip["spi"] {
    const { net, pieces, powered } = this.#wiring;
    const board = this.#board as InstanceId;
    const mine = new Map(this.#chip?.pins.map((pin_id) => [pin_id, net({ instance_id: board, pin_id })]));
    const parts = this.#listening
      .filter(({ id }) => powered(id) === true)
      .map(({ id, device }) => {
        const { data, clock, select } = device.pins;
        const at = (pin_id: string) => net({ instance_id: id, pin_id });
        const from = range(pieces.get(id)?.part.pins.find((p) => p.id === select)?.volts)?.low;
        const answers = device.pins.reply;
        const reply = answers === undefined ? undefined : at(answers);
        return { device, data: at(data), clock: at(clock), ...(select && { select: at(select) }), reply, from };
      });
    return {
      send: (bytes, wires) => {
        const joined = (pins: string[], to: number) => pins.some((pin) => mine.get(pin) === to);
        const isLow = (to: number, from: number | undefined) =>
          from !== undefined && (this.#volts(to).volts ?? Number.POSITIVE_INFINITY) < from;
        const past: [SpiDevice, "not_chosen" | "other_wires"][] = [];
        let back: number | undefined;
        for (const { device, data, clock, select, reply, from } of parts) {
          if (!joined(wires.data, data) || !joined(wires.clock, clock)) past.push([device, "other_wires"]);
          else if (select === undefined || joined(wires.selects, select) || isLow(select, from)) {
            const answer = device.write(bytes);
            if (reply !== undefined && joined(wires.replies ?? [], reply)) back = answer ?? back;
          } else past.push([device, "not_chosen"]);
        }
        // What another part took was meant for that one, so nobody missed it.
        if (past.length === parts.length) for (const [device, why] of past) device.missed(why, bytes.length);
        return back;
      },
    };
  }

  // Time and motion ----------------------------------------------------------

  /** Where a piece is now, in the product's space. */
  #where(id: InstanceId): Pose | undefined {
    const fallen = this.#loose?.pose(id);
    if (fallen) return fallen;
    const pose = this.#mechanism.pose(id);
    return pose && this.#vehicle.drives ? placedAfter(this.#vehicle.pose, pose) : pose;
  }

  /** What nothing drives swings under its weight and the pull of any line. */
  #swing(seconds: number) {
    for (const [joint, load] of this.#loads.free()) {
      // The floor turns a wheel that nothing drives.
      if (this.#wheels.has(joint)) continue;
      if (!load.inertiaKnown || load.inertia <= 0) continue;
      const speed = nextSpeed({
        speed: this.#swinging.get(joint) ?? 0,
        seconds,
        push: 0,
        // The air and the bearing take a little, so that it comes to rest.
        drag: load.inertia,
        load,
      });
      const before = this.#mechanism.position(joint);
      const reached = speed ? this.#moveJoint(joint, before + speed * seconds) : before;
      const stopped = Math.abs(reached - before - speed * seconds) > 1e-9;
      this.#swinging.set(joint, stopped ? 0 : speed);
      if (reached !== before) this.#lastMove = this.#now;
    }
  }

  #tick() {
    this.#ticks++;
    this.#chip?.tick();
    const length = 1 / TICKS_PER_SECOND;
    this.#physics.snap(this.#now);
    for (const part of this.#parts) {
      part.run.tick?.(length);
      if (part.run.motor) this.#moveMotor(part.id, part.run.motor, part.drives, length);
    }
    // What was sent by radio arrives one step later.
    const sent = this.#air.splice(0);
    for (const { from, text } of sent) {
      // A receiver with no power hears nothing.
      for (const part of this.#parts)
        if (part.id !== from && this.#wiring.powered(part.id) === true) part.run.receive?.(text);
    }
    if (sent.length > 0) this.#settle();
    this.#swing(length);
    if (this.#vehicle.drives && this.#vehicle.step()) this.#lastMove = this.#now;
    const moved = this.#vehicle.drives ? (pose: Pose) => placedAfter(this.#vehicle.pose, pose) : undefined;
    if (this.#physics.step(length, moved)) this.#lastMove = this.#now;
    // Weight is looked at ten times a second, and once at the start.
    if (this.#ticks % 100 === 1) this.#structure.check(this.#now);
    this.#settle();
    for (const [key, { since, island, at, what }] of this.#surges) {
      if (this.#clock() - since < SURGE_SECONDS) continue;
      this.#active.get(island)?.add(this.#problems.begin(this.#clock(), "too_much_current", what, [at]));
      this.#surges.delete(key);
    }
    if (this.#ticks % 10 === 0) this.#checkInputs();
    // A wire is looked at 50 times a second, and only when something has moved.
    if (this.#ticks % 20 === 0 && this.#lastMove >= this.#snagged) {
      this.#snagged = this.#now;
      this.#snags.check(this.#now);
    }
  }

  #moveMotor(id: InstanceId, motor: Motor, drives: Running["drives"], length: number) {
    const from = motor.position;
    const load = this.#loads.on(id);
    const aimed = motor.aim(length, load);
    let to = aimed;
    let blocked: JointId | undefined;
    // Joints on one motor turn together, so the first that stops it stops them all.
    for (const { joint, ratio, offset } of drives) {
      const wanted = ratio * to + offset;
      const reached = this.#moveJoint(joint, wanted);
      if (reached === wanted) continue;
      to = (reached - offset) / ratio;
      blocked = joint;
    }
    // The others go back to where the stopped one is, and it stays marked as the one that was stopped.
    if (to !== aimed) {
      for (const { joint, ratio, offset } of drives) {
        if (joint !== blocked) this.#moveJoint(joint, ratio * to + offset);
      }
    }
    if (to !== from) this.#lastMove = this.#now;
    motor.put(to);
    this.#checkStall(id, motor, blocked, load);
  }

  /** Says so when a motor wants to move and cannot, once it lasts. */
  #checkStall(id: InstanceId, motor: Motor, blocked: JointId | undefined, load: Load | undefined) {
    const { effort } = motor;
    const old = this.#stuck.get(id);
    let why: Stuck | undefined;
    if (effort?.stalled) why = "weak";
    else if (blocked !== undefined) why = "blocked";
    else if (effort?.runs_away) why = "runs_away";
    else if (effort?.gears_hold) why = "gears_hold";
    else if (effort?.needs_most !== undefined && effort.needs_most >= effort.gives) why = "may_stall";
    if (old && why !== old.why && (why || this.#now - old.seen >= LASTING_SECONDS)) {
      // With analogWrite it pushes and lets go many times a second, so one step without it does not end it.
      if (old.problem !== undefined) this.#problems.end(this.#now, old.problem);
      this.#stuck.delete(id);
    }
    if (!why) return;
    const now = this.#stuck.get(id) ?? { why, since: this.#now, seen: this.#now };
    now.seen = this.#now;
    this.#stuck.set(id, now);
    const piece = this.#wiring.pieces.get(id);
    // A servo can pass its heaviest place quickly. The push of a plain motor takes a few steps to be measured.
    const passes = why === "may_stall" || why === "runs_away" || why === "gears_hold";
    const wait = passes && piece?.part.actuator?.control.control === "pulse" ? 0 : LASTING_SECONDS;
    if (now.problem !== undefined || this.#now - now.since < wait) return;
    const pins = (piece?.part.pins ?? []).map((p) => ({ instance_id: id, pin_id: p.id }));
    now.problem = this.#problems.begin(this.#now, "stalled", this.#stallText(id, why, effort, blocked, load), pins);
  }

  #stallText(
    id: InstanceId,
    why: Stuck,
    effort: Effort | undefined,
    blocked: JointId | undefined,
    load: Load | undefined,
  ): string {
    const { pieces } = this.#wiring;
    const actuator = pieces.get(id)?.part.actuator;
    const nameOf = (piece: string) => pieces.get(piece)?.instance.name ?? piece;
    const name = nameOf(id);
    const say = (n: number) => inStrength(n, actuator?.moves !== "slides");
    if (why === "blocked" || !effort) {
      const joint = [...this.#mechanism.joints].find((j) => j.id === blocked)?.name;
      const by = blocked === undefined ? undefined : this.#held.get(blocked);
      const what =
        by?.by === "contact" ? `${nameOf(by.with[0])} touches ${nameOf(by.with[1])}` : `${joint} is at its stop`;
      return `${name} stalls. It keeps pushing, and ${what}. A real motor gets hot this way. Change where the sketch sends it.`;
    }
    const { needs, gives, sure, needs_most: needsMost = 0 } = effort;
    const help = "Use a stronger motor, gears, or a lighter load.";
    if (why === "runs_away") {
      return `${name} cannot hold its load back while it lets it down. That needs ${sure ? "" : "about "}${say(needs)} here, and it gives ${say(gives)} at most, so the load can fall. ${help}`;
    }
    if (why === "gears_hold") {
      return `${name} holds its load only because of the friction in its gears. By itself it gives ${say(gives)} at most, which is too little. Worn or oiled gears can let go. ${help}`;
    }
    if (why === "may_stall") {
      return `${name} may stall. When its load is as heavy as the records allow, it needs ${say(needsMost)} here, and it gives ${say(gives)} at most. ${help}`;
    }
    if (gives === 0) {
      return `${name} stalls. It does not get enough current to turn itself, even with nothing attached. Give it more voltage, or take out what holds the current back.`;
    }
    const most = load?.from[0];
    const share = needs * (actuator?.moves === "slides" ? 1 : PER_DEGREE);
    const weight =
      most && Math.abs(most.hold) > share / 2
        ? ` Most of that is the weight of ${most.name}, ${Number(most.kg.toPrecision(3))} kg.`
        : "";
    const least = sure ? "" : "at least ";
    const figures =
      needs > gives
        ? `It needs ${least}${say(needs)} here, and it gives ${say(gives)} at most.`
        : `It needs ${least}${say(needs)} here, which is all that it gives.`;
    return `${name} stalls. ${figures}${weight} ${help}`;
  }

  /** Moves a joint as far as its stops and other pieces allow, and returns where it is. */
  #moveJoint(joint: JointId, wanted: number): number {
    const mechanism = this.#mechanism;
    const before = mechanism.position(joint);
    // A figure that has run away must not spread to every piece.
    const allowed = mechanism.within(joint, Number.isNaN(wanted) ? before : wanted);
    const blockers = this.#contacts.move(joint, allowed, this.#now);
    const reached = mechanism.position(joint);
    if (reached !== before) this.#lastMove = this.#now;
    if (blockers) this.#held.set(joint, { by: "contact", with: blockers });
    else if (allowed !== wanted) this.#held.set(joint, { by: "its_stop" });
    else this.#held.delete(joint);
    return reached;
  }

  #moveByHand(id: JointId, position: number) {
    const joint = this.#project.joints.find((j) => j.id === id);
    if (joint?.driven_by) {
      this.#limits.add(
        `${joint.name} has a motor. Turning it by hand against its motor is not simulated yet, so nothing happened.`,
      );
      return;
    }
    this.#swinging.delete(id);
    this.#moveJoint(id, position);
  }

  #target(input: Input) {
    if (input.input === "move_joint") {
      const { joint_id } = input.joint;
      const found = [...this.#mechanism.joints].some((j) => j.id === joint_id);
      if (!found || !Number.isFinite(input.joint.position)) throw new Error(`"${joint_id}" cannot be moved there.`);
      return {};
    }
    if (input.input === "dial" && !(input.share >= 0 && input.share <= 1)) throw new Error("A dial goes from 0 to 1.");
    if (!this.#wiring.pieces.has(input.instance_id)) throw new Error(`There is no piece "${input.instance_id}".`);
    return { instance: input.instance_id };
  }

  #giveDue() {
    for (let next = this.#ahead[0]; next && next.at_seconds <= this.#now; next = this.#ahead[0]) {
      this.#ahead.shift();
      // The run's own input is not somebody stepping in.
      const stepped_in = this.#stepped_in;
      this.give(next.input, true);
      this.#stepped_in = stepped_in;
      const last = this.#givenInputs.at(-1);
      if (last) last.at_seconds = next.at_seconds;
    }
  }

  #print(byte: number) {
    const serial = this.#serial;
    serial.text += this.#decoder.decode(Uint8Array.of(byte), { stream: true });
    if (serial.text.length <= 2 * MOST_SERIAL) return;
    // What a check waits to see is noted before it is thrown away.
    for (const { instance_id, contains } of this.#unseen)
      if (!instance_id && contains && serial.text.includes(contains)) this.#printed.add(contains);
    serial.dropped += serial.text.length - MOST_SERIAL;
    serial.text = serial.text.slice(-MOST_SERIAL);
  }
}
