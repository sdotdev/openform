import { expect, test } from "vitest";

/** Windows and most Macs see `Jobs.tsx` and `jobs.ts` as one module, and the build stops there. */
test("no two modules have names that differ only in their capitals", () => {
  const files = Object.keys(import.meta.glob("./**/*.{ts,tsx}")).map((file) => file.replace(/\.tsx?$/, ""));
  const seen = new Map<string, string>();
  const alike = files.filter((file) => {
    const other = seen.get(file.toLowerCase());
    seen.set(file.toLowerCase(), file);
    return other !== undefined && other !== file;
  });
  expect(files.length).toBeGreaterThan(100);
  expect(alike).toEqual([]);
});
