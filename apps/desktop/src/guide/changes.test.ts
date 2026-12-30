import { expect, test } from "vitest";
import { fieldsChanged, inShort, type One } from "./changes";

test("says which values differ, with both where they are short", () => {
  const was = { name: "Arm", size: { length: { value: 180, source: "a" } }, code: "x".repeat(40) };
  const now = { name: "Arm", size: { length: { value: 240, source: "b" } }, code: "y".repeat(40) };
  expect(fieldsChanged(was, now)).toEqual(["size length: 180 → 240", "code"]);
});

test("tells many of one sort as a number, and one by its name", () => {
  const one = (record: string, name: string) => ({ target: { record, id: name }, name }) as One;
  expect(inShort([one("dossier", "the dossier"), one("brief", "the Brief"), one("part", "part Lid")])).toBe(
    "the Brief, part Lid",
  );
  expect(inShort([one("wire", "a"), one("wire", "b")])).toBe("2 wires");
  const same = (id: string) => ({ target: { record: "friction", id }, name: "a friction figure" }) as One;
  expect(inShort([same("a"), same("b")])).toBe("2 friction figures");
});
