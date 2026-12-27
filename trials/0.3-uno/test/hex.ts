import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Firmware compiled by `npm run firmware`, which `npm test` runs first. */
export const firmware = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../build/${name}.hex`, import.meta.url)), 'utf8');
