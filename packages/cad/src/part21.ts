/*
 * Reads the text of a STEP file (ISO 10303-21) for what the engine leaves out:
 * names, colours and units. Only entities of the wanted kinds are kept, so a
 * large file costs little memory. The file is untrusted, so nothing here
 * follows how deep or how long it says things are.
 */

/** A reference is a plain number, because there are so many. `null` is "not given". */
export type Value = number | string | { real: number } | { word: string } | null | Value[];

export interface Entity {
  id: number;
  /** Which one it is in the file, counted from 1. */
  place: number;
  /** One kind with its values, or several for an entity that is many things at once. */
  parts: Map<string, Value[]>;
}

export interface Part21 {
  schema: string;
  entities: Map<number, Entity>;
  /** How many there are of each kind that was asked for. */
  counts: Map<string, number>;
  /** Which one in the file each face is, by its number. There are too many to keep whole. */
  faces: Map<number, number>;
}

const [QUOTE, SEMICOLON, SLASH, STAR, HASH, OPEN, EQUALS] = [39, 59, 47, 42, 35, 40, 61];
/** One entity may not be longer than this. Real ones are far shorter. */
const LONGEST = 20_000_000;
/** Real files have two or three levels of lists. */
const DEEPEST = 50;

export function isPart21(bytes: Uint8Array): boolean {
  const start = bytes.subarray(bytes[0] === 0xef ? 3 : 0, 65536);
  for (const [from, to] of statements(start)) return latin(start.subarray(from, to)).trim() === "ISO-10303-21";
  return false;
}

const latin = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

export function readPart21(bytes: Uint8Array, keep: ReadonlySet<string>, count: ReadonlySet<string>): Part21 {
  const found: Part21 = { schema: "", entities: new Map(), counts: new Map(), faces: new Map() };
  const text = decoder(bytes);
  let place = 0;
  for (const [from, to] of statements(bytes)) {
    if (bytes[from] !== HASH) {
      if (to - from > 10_000 || found.schema) continue;
      const schema = /^FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(latin(bytes.subarray(from, to)));
      if (schema) found.schema = schema[1] as string;
      continue;
    }
    let at = from + 1;
    let id = 0;
    for (; at < to; at++) {
      const digit = (bytes[at] as number) - 48;
      if (digit < 0 || digit > 9) break;
      id = id * 10 + digit;
    }
    while (at < to && (bytes[at] === EQUALS || (bytes[at] as number) <= 32)) at++;
    place++;
    const start = at;
    while (at < to && bytes[at] !== OPEN) at++;
    if (at > start) {
      const kind = at - start < 100 ? latin(bytes.subarray(start, at)).trim().toUpperCase() : "";
      if (kind === "ADVANCED_FACE" || kind === "FACE_SURFACE") found.faces.set(id, place);
      if (count.has(kind)) found.counts.set(kind, (found.counts.get(kind) ?? 0) + 1);
      if (keep.has(kind) && to - at < LONGEST) {
        const values = valuesOf(text(at, to))?.[0];
        if (Array.isArray(values)) found.entities.set(id, { id, place, parts: new Map([[kind, values]]) });
      }
    } else if (to - at < 100_000) {
      // One entity that is several things: ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )
      const parts = partsOf(text(at, to), keep);
      if (parts.size) found.entities.set(id, { id, place, parts });
    }
  }
  return found;
}

/** Where each statement starts and ends, without the semicolon, minding texts and remarks. */
function* statements(bytes: Uint8Array): Generator<[number, number]> {
  let from = -1;
  for (let at = 0; at < bytes.length; at++) {
    const byte = bytes[at] as number;
    if (byte === SLASH && bytes[at + 1] === STAR) {
      at += 2;
      while (at < bytes.length && !(bytes[at] === STAR && bytes[at + 1] === SLASH)) at++;
      at++;
      continue;
    }
    if (byte === SEMICOLON) {
      if (from >= 0) yield [from, at];
      from = -1;
      continue;
    }
    if (from < 0 && byte > 32) from = at;
    // A quote in a text is written twice, which ends it and begins it again.
    if (byte === QUOTE) while (++at < bytes.length && bytes[at] !== QUOTE);
  }
}

/** Texts should be plain ASCII. Some programs write UTF-8 all the same, and others their own code page. */
function decoder(bytes: Uint8Array) {
  const strict = new TextDecoder("utf-8", { fatal: true });
  return (from: number, to: number) => {
    const slice = bytes.subarray(from, to);
    try {
      return strict.decode(slice);
    } catch {
      try {
        // Programs break long lines after so many bytes, also inside a letter.
        return strict.decode(slice.filter((byte) => byte !== 10 && byte !== 13));
      } catch {
        return latin(slice);
      }
    }
  };
}

const TOKEN =
  /\s+|\/\*[\s\S]*?\*\/|'([^']*(?:''[^']*)*)'|#(\d+)|([-+]?\d+\.?\d*(?:E[-+]?\d+)?)|\.(\w+)\.|([A-Z_]\w*)|[(),$*]|"[^"]*"/iy;

/** The values in a text such as `('a',#5,(1.,2.))`, or nothing if it cannot be read. */
function valuesOf(text: string): Value[] | undefined {
  const root: Value[] = [];
  const open: Value[][] = [root];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const token = TOKEN.exec(text);
    if (!token) return undefined;
    const [all, quoted, ref, real, word] = token;
    const list = open.at(-1) as Value[];
    if (all === "(") {
      if (open.length > DEEPEST) return undefined;
      const inner: Value[] = [];
      list.push(inner);
      open.push(inner);
    } else if (all === ")") {
      open.pop();
      if (!open.length) return undefined;
    } else if (quoted !== undefined) list.push(plain(quoted));
    else if (ref !== undefined) list.push(Number(ref));
    else if (real !== undefined) list.push({ real: Number(real) });
    else if (word !== undefined) list.push({ word: word.toUpperCase() });
    else if (all === "$" || all === "*") list.push(null);
    // A kind before a value, as in LENGTH_MEASURE(25.4), leaves only the value in its own list.
  }
  return open.length === 1 ? root : undefined;
}

/** The wanted kinds in an entity that is several things at once. */
function partsOf(text: string, keep: ReadonlySet<string>): Map<string, Value[]> {
  const parts = new Map<string, Value[]>();
  const outer = text.trim();
  if (!outer.startsWith("(") || !outer.endsWith(")")) return parts;
  const inner = outer.slice(1, -1);
  // The kinds stand outside any text and any list.
  let [depth, name, from] = [0, "", 0];
  for (const { 0: token, index } of inner.matchAll(/'[^']*(?:''[^']*)*'|[()]|[A-Z_]\w*/gi)) {
    if (token === "(") {
      if (depth++ === 0) from = index;
    } else if (token === ")") {
      if (--depth === 0 && keep.has(name)) {
        const values = valuesOf(inner.slice(from, index + 1))?.[0];
        if (Array.isArray(values)) parts.set(name, values);
      }
    } else if (depth === 0) name = token.toUpperCase();
  }
  return parts;
}

/** A text as people read it. STEP writes other letters as codes. */
export function plain(text: string): string {
  const codes = (hex: string, size: number) =>
    (hex.match(new RegExp(`.{${size}}`, "g")) ?? [])
      .map((code) => Number.parseInt(code, 16))
      .map((code) => (code <= 0x10ffff ? String.fromCodePoint(code) : "\uFFFD"))
      .join("");
  return (
    text
      // Programs break long lines anywhere, and such a break is not part of the text.
      .replace(/[\r\n]/g, "")
      .replace(/''/g, "'")
      .replace(/\\X2\\([0-9A-F]*)\\X0\\/gi, (_, hex: string) =>
        // Each code is half of a letter when the letter needs two.
        (hex.match(/.{4}/g) ?? []).map((code) => String.fromCharCode(Number.parseInt(code, 16))).join(""),
      )
      .replace(/\\X4\\([0-9A-F]*)\\X0\\/gi, (_, hex: string) => codes(hex, 8))
      .replace(/\\X\\([0-9A-F]{2})/gi, (_, hex: string) => codes(hex, 2))
      .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128))
      .replace(/\\P[A-I]\\/g, "")
      .replace(/\\\\/g, "\\")
      .trim()
  );
}
