import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { example, filesIn, notices } from "./notices.mjs";

const pack = (name, licence, texts) => ({ name, version: "1.0.0", licence, authors: "A. Writer", texts });

test("a shipped package with no licence text fails the build", () => {
  assert.throws(() => notices([pack("odd", "Zlib", [])]), /No licence text for: odd 1\.0\.0 \(Zlib\)/);
  assert.throws(() => notices([pack("unnamed", undefined, [])]), /unnamed/);
  // Nothing to borrow the Apache words from.
  assert.throws(() => notices([pack("alone", "Apache-2.0", [])]), /alone/);
});

test("a package without its file gets the standard text, with its authors where the licence names them", () => {
  const apache = "Apache License\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION";
  const all = notices([
    pack("full", "Apache-2.0", [apache]),
    pack("bare", "Zlib OR Apache-2.0", []),
    pack("small", "MIT", []),
  ]);
  assert.match(all, /bare 1\.0\.0 .*\nfull 1\.0\.0 |bare 1\.0\.0[\s\S]*no licence file[\s\S]*TERMS AND CONDITIONS/);
  assert.match(all, /Copyright \(c\) the authors of small: A\. Writer/);
});

test("a licence joined with AND needs a standard text for every part", () => {
  const both = notices([pack("two", "MIT AND BSD-3-Clause", [])]);
  assert.match(both, /Permission is hereby granted/);
  assert.match(both, /Redistribution and use in source and binary forms/);
  assert.throws(() => notices([pack("half", "MIT AND Zlib", [])]), /half/);
  assert.throws(() => notices([pack("grouped", "(MIT OR Apache-2.0) AND Unicode-3.0", [])]), /grouped/);
});

test("one text is printed once, and Open CASCADE says where its source is", () => {
  const all = notices([
    pack("b", "MIT", ["same words"]),
    pack("a", "MIT", ["same words"]),
    pack("replicad-opencascadejs", "LGPL-2.1-only", ["LGPL words"]),
  ]);
  assert.equal(all.split("same words").length, 2);
  assert.match(all, /a 1\.0\.0 \(MIT\)\nb 1\.0\.0 \(MIT\)/);
  assert.match(all, /github\.com\/Open-Cascade-SAS\/OCCT[\s\S]*LGPL words/);
});

test("licence, notice and copying files are read, also from a folder of them", () => {
  const folder = mkdtempSync(join(tmpdir(), "notices-"));
  try {
    mkdirSync(join(folder, "LICENSES"));
    writeFileSync(join(folder, "LICENSES", "MIT.txt"), "in a folder");
    writeFileSync(join(folder, "NOTICE"), "a notice\r\n");
    writeFileSync(join(folder, "COPYING"), "copying");
    writeFileSync(join(folder, "README.md"), "not this");
    assert.deepEqual(filesIn(folder, ["missing/COPYING"]).sort(), ["a notice", "copying", "in a folder"]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("the firmware of the example says what is in it, and where the source is", () => {
  const all = notices(example([pack("replicad-opencascadejs", "LGPL-2.1-only", ["LGPL words"])]));
  assert.match(all, /Arduino AVR core 1\.8\.6[\s\S]*ArduinoCore-avr\/tree\/1\.8\.6[\s\S]*LGPL words/);
  assert.match(all, /Arduino Servo 1\.3\.0[\s\S]*Servo\/tree\/1\.3\.0[\s\S]*LGPL words/);
  assert.match(all, /Portions of AVR-LibC are Copyright/);
  // Without the words of the licence, the app is not built.
  assert.throws(() => notices(example([])), /No licence text for: Arduino AVR core/);
});
