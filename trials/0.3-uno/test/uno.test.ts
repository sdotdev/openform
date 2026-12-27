import { expect, it } from 'vitest';
import { parseIntelHex } from '../src/uno.ts';

it('reads Intel HEX', () => {
  const flash = parseIntelHex(':0400100001020304E2\n:00000001FF\n');
  expect([...flash.slice(15, 21)]).toEqual([0xff, 1, 2, 3, 4, 0xff]);
});

it.each([
  ['a bad checksum', ':0400100001020304E3\n:00000001FF'],
  ['a missing end record', ':0400100001020304E2'],
  ['text that is not HEX', 'hello'],
  ['data past the end of flash', ':047FFE000102030475\n:00000001FF'],
])('refuses %s', (_, hex) => {
  expect(() => parseIntelHex(hex)).toThrow();
});
