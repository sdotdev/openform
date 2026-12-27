/** What a pin of a chip does to its wire. A pull-up is a weak pull to the chip's own supply. */
export type Drive = "high" | "low" | "off" | "pulled_up";

/** Answers a chip that talks on an I2C bus. Bytes, because the chip models work in bytes too. */
export interface I2cBus {
  /** True when a device answers to the address. */
  connect(address: number, write: boolean): boolean;
  write(byte: number): boolean;
  read(): number;
  stop(): void;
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
  readonly levels: { lowBelow: number; highAbove: number; mostVolts: number; pullUpOhms: number; supply: number };
  readonly i2c: { data: string; clock: string };
  readonly seconds: number;
  runTo(seconds: number): void;
  drive(pin: string): Drive;
  /** Called at the moment a pin starts to drive its wire differently. */
  onDrive: (pin: string) => void;
  /** Called when firmware measures the voltage on a pin, before it gets the answer. */
  onAnalogRead: (pin: string) => void;
  /** The voltage on an input pin. Undefined when nothing sets it. */
  setVolts(pin: string, volts: number | undefined): void;
  bus: I2cBus | undefined;
  onSerial: (byte: number) => void;
  sendSerial(text: string): void;
  /** Called every simulated millisecond, for work that must not depend on how a run is cut into pieces. */
  tick(): void;
}
