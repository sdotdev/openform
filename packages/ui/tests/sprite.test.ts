import { describe, expect, it } from "vitest";
import { sprites } from "../src/sprite";

describe("sprites", () => {
  it.each(Object.entries(sprites))("%s is drawn as 16 by 16 dots", (_, rows) => {
    expect(rows).toHaveLength(16);
    for (const row of rows) expect(row).toMatch(/^[#+\-.]{16}$/);
  });
});
