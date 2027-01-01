// What the boards are, for those who do not run one: the check of the wiring needs no simulator.

/** d0 to d7 are port D, d8 to d13 port B, and a0 to a5 port C. */
export const UNO_PLACES = new Map<string, { port: 0 | 1 | 2; bit: number }>([
  ...Array.from({ length: 14 }, (_, n) => [`d${n}`, { port: n < 8 ? 0 : 1, bit: n % 8 }] as const),
  ...Array.from({ length: 6 }, (_, n) => [`a${n}`, { port: 2, bit: n }] as const),
]);

/** ATmega328P datasheet, "DC characteristics" at 5 V. The pull-up is 20 to 50 kΩ, and this is the middle. */
export const UNO_LEVELS = { lowBelow: 1.5, highAbove: 3, mostVolts: 5.5, pullUpOhms: 35_000, supply: 5 };

/** The GPIOs that the Pico's header brings out. */
export const PICO_NUMBERS: readonly number[] = [...Array.from({ length: 23 }, (_, n) => n), 26, 27, 28];

/** RP2040 datasheet, "IO electrical characteristics" at 3.3 V. The pulls are 50 to 80 kΩ, and this is the middle. */
export const PICO_LEVELS = {
  lowBelow: 0.8,
  highAbove: 2,
  mostVolts: 3.6,
  pullUpOhms: 65_000,
  pullDownOhms: 65_000,
  supply: 3.3,
};

/** By number, those that the chip's package brings out. 26 to 32 are for its own flash memory. */
export const ESP32_S3_NUMBERS: readonly number[] = Array.from({ length: 49 }, (_, n) => n).filter(
  (n) => n <= 21 || n >= 33,
);

/** By number, those that the chip's package brings out for a board to use. 11 to 17 are for its own flash memory. */
export const ESP32_C3_NUMBERS: readonly number[] = Array.from({ length: 22 }, (_, n) => n).filter(
  (n) => n <= 10 || n >= 18,
);

/** ESP32-S3 datasheet, "DC characteristics (3.3 V, 25 °C)": a quarter and three quarters of the supply, and 45 kΩ. */
export const ESP32_S3_LEVELS = {
  lowBelow: 0.825,
  highAbove: 2.475,
  mostVolts: 3.6,
  pullUpOhms: 45_000,
  pullDownOhms: 45_000,
  supply: 3.3,
};

/** The ESP32-C3 datasheet gives the same figures. */
export const ESP32_C3_LEVELS = ESP32_S3_LEVELS;
