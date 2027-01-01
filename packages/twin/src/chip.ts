import type { Phone } from "./phone.ts";
import type { UsbComputer } from "./usb.ts";

/** What a pin of a chip does to its wire. A pull-up is a weak pull to the chip's own supply. */
export type Drive = "high" | "low" | "off" | "pulled_up" | "pulled_down";

/** Answers a chip that talks on an I2C bus. Bytes, because the chip models work in bytes too. */
export interface I2cBus {
  /** The chip calls an address on the wires at these two of its pins. True when a device answers. */
  connect(address: number, write: boolean, wires: { data: string; clock: string }): boolean;
  write(byte: number): boolean;
  read(): number;
  stop(): void;
}

/** Hears what a chip sends over SPI. Nothing answers it yet, so the chip reads ones. */
export interface SpiBus {
  /** `selects` are the pins with which the chip itself chooses a part, and that are low now. */
  send(
    bytes: Uint8Array,
    wires: { data: string[]; clock: string[]; selects: string[]; replies?: string[] },
  ): number | undefined;
}

/**
 * A simulated chip with the board around it. Everything outside it is reached
 * through pins, by the ids that the part record uses, so another chip fits the
 * same part models.
 */
export interface Chip {
  /** The pins that firmware can set or read. */
  readonly pins: readonly string[];
  /** What the chip's own datasheet says about its inputs. */
  readonly levels: {
    lowBelow: number;
    highAbove: number;
    mostVolts: number;
    pullUpOhms: number;
    /** Absent when the chip has none. */
    pullDownOhms?: number;
    supply: number;
  };
  readonly seconds: number;
  runTo(seconds: number): void;
  /** Takes the power away, or gives it back, and then the program starts from its beginning. */
  power?(on: boolean): void;
  /** Calls `what` so many seconds of simulated time from now. Absent when the chip cannot time it that finely. */
  after?(seconds: number, what: () => void): void;
  drive(pin: string): Drive;
  /** Called at the moment a pin starts to drive its wire differently. */
  onDrive: (pin: string) => void;
  /** Called when firmware measures the voltage on a pin, before it gets the answer. */
  onAnalogRead: (pin: string) => void;
  /** The voltage on an input pin. Undefined when nothing sets it. */
  setVolts(pin: string, volts: number | undefined): void;
  bus: I2cBus | undefined;
  spi: SpiBus | undefined;
  onSerial: (byte: number) => void;
  sendSerial(text: string): void;
  /** The computer at the other end of the USB cable, for a chip that is a USB device by itself. */
  readonly usb?: UsbComputer | undefined;
  /** The phone on the board's own Wi-Fi, for a chip with a radio. */
  readonly phone?: Phone;
  /** What this chip does and its simulation does not, in plain words. It can grow during a run. */
  leavesOut(): readonly string[];
  /** Called every simulated millisecond, for work that must not depend on how a run is cut into pieces. */
  tick(): void;
}
