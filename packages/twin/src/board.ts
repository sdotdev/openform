// What an Arduino Uno R3 is, for those who do not run one: the check of the wiring needs no simulator.

/** d0 to d7 are port D, d8 to d13 port B, and a0 to a5 port C. */
export const UNO_PLACES = new Map<string, { port: 0 | 1 | 2; bit: number }>([
  ...Array.from({ length: 14 }, (_, n) => [`d${n}`, { port: n < 8 ? 0 : 1, bit: n % 8 }] as const),
  ...Array.from({ length: 6 }, (_, n) => [`a${n}`, { port: 2, bit: n }] as const),
]);

/** ATmega328P datasheet, "DC characteristics" at 5 V. The pull-up is 20 to 50 kΩ, and this is the middle. */
export const UNO_LEVELS = { lowBelow: 1.5, highAbove: 3, mostVolts: 5.5, pullUpOhms: 35_000, supply: 5 };
