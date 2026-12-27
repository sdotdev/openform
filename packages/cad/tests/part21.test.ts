import { expect, test } from "vitest";
import { isPart21, plain, readPart21 } from "../src/part21.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const read = (data: string, kinds = ["A", "B"]) =>
  readPart21(
    bytes(`ISO-10303-21;HEADER;FILE_SCHEMA(('S 1'));ENDSEC;DATA;${data}ENDSEC;`),
    new Set(kinds),
    new Set(["C"]),
  );

test("values, texts, lists, remarks and entities that are several things", () => {
  const { schema, entities, counts } = read(`
    /* #9=A('no;'); */
    #1 = A ( 'it''s; #2=B()', #3 , (1., -2.5E-1, (.T.)), $, * );
    #2=C();#4=C('x');
    #30=(A('p')Z((1))B(#1,LENGTH_MEASURE(25.4)));`);
  expect(schema).toBe("S 1");
  expect([...entities.keys()]).toEqual([1, 30]);
  expect(entities.get(1)?.parts.get("A")).toEqual([
    "it's; #2=B()",
    3,
    [{ real: 1 }, { real: -0.25 }, [{ word: "T" }]],
    null,
    null,
  ]);
  expect(entities.get(30)?.parts).toEqual(
    new Map([
      ["A", ["p"]],
      ["B", [1, [{ real: 25.4 }]]],
    ]),
  );
  // The fourth one in the file, whatever its number is.
  expect(entities.get(30)?.place).toBe(4);
  expect(counts.get("C")).toBe(2);
});

test("letters that STEP writes as codes, and files that do not", () => {
  expect(plain(String.raw`Geh\X2\00E4\X0\use \X\D8 5 \S\d \\ \X2\D83DDE00\X0\ \X4\0001F600\X0\ `)).toBe(
    "Gehäuse Ø 5 ä \\ 😀 😀",
  );
  expect(read("#1=A('Gehäuse');").entities.get(1)?.parts.get("A")).toEqual(["Gehäuse"]);
  const old = bytes("#1=A('Geh?use');").map((b) => (b === 63 ? 0xe4 : b));
  expect(
    readPart21(old, new Set(["A"]), new Set())
      .entities.get(1)
      ?.parts.get("A"),
  ).toEqual(["Gehäuse"]);
  // Long lines are broken anywhere, also inside a letter.
  const broken = new Uint8Array([...bytes("#1=A('Geh"), 0xc3, 13, 10, 0xa4, ...bytes("use\nteil');")]);
  expect(
    readPart21(broken, new Set(["A"]), new Set())
      .entities.get(1)
      ?.parts.get("A"),
  ).toEqual(["Gehäuseteil"]);
});

test("only STEP files are taken for one", () => {
  for (const yes of ["ISO-10303-21;", "\uFEFF ISO-10303-21 ;", "/* a */ /* ISO */\nISO-10303-21;\nHEADER;"]) {
    expect(isPart21(bytes(yes))).toBe(true);
  }
  for (const no of ["", "ISO-10303-21", "solid ISO-10303-21;", "x;ISO-10303-21;", "/* ISO-10303-21;"]) {
    expect(isPart21(bytes(no))).toBe(false);
  }
});

test("damaged and hostile texts are left out, quickly", { timeout: 5_000 }, () => {
  const many = 200_000;
  for (const bad of [
    `#1=A(${"(".repeat(many)});`,
    `#1=A(${"(".repeat(many)}${")".repeat(many)});`,
    `#1=A('${"''".repeat(many)});`,
    `#1=(${"A(".repeat(20_000)});`,
    `#1=(${"'".repeat(50_001)});`,
    `${"/**/".repeat(many)}#1=B(`,
    "#1=A(#);",
    "#1=A(1));",
    "#=;##;#1;=A();",
    `#1=A(${"/*".repeat(many)}`,
  ]) {
    expect([...read(bad).entities.values()].filter((e) => e.parts.has("A"))).toEqual([]);
  }
  expect(isPart21(bytes("/**/".repeat(many)))).toBe(false);
});
