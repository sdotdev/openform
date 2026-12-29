import type { Artifact, FileEntry, ProjectPath } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { foldersAbove, isRecords, programIn, programOf } from "./program";

const result = (kind: Artifact["kind"], ...paths: string[]) =>
  ({ kind, latest: { files: paths.map((path) => ({ path })) } }) as unknown as Artifact;
const entry = (kind: FileEntry["kind"], name: string) => ({ kind, name, path: name as ProjectPath });

describe("the program of a project", () => {
  it("is the .ino of a sketch, before other source and never a shape's file", () => {
    const made = [
      result("shape", "cad/Lid/Lid.py"),
      result("firmware", "firmware/lamp.hex"),
      result("sketch", "firmware/lamp/led.cpp", "firmware/lamp/lamp.ino"),
    ];
    expect(programOf(made)).toBe("firmware/lamp/lamp.ino");
    expect(programOf([result("shape", "cad/Lid/Lid.py")])).toBeUndefined();
  });

  it("is found among listed files, a main file first", () => {
    expect(programIn([entry("file", "pins.c"), entry("file", "main.c")])).toBe("main.c");
    expect(programIn([entry("folder", "old.ino"), entry("file", "README.md")])).toBeUndefined();
  });

  it("has folders above it, and record folders are told apart", () => {
    expect(foldersAbove("a/b/c.ino" as ProjectPath)).toEqual(["a", "a/b"]);
    expect(isRecords(entry("folder", "parts"))).toBe(true);
    expect(isRecords(entry("folder", "firmware"))).toBe(false);
    expect(isRecords(entry("file", "parts"))).toBe(false);
  });
});
