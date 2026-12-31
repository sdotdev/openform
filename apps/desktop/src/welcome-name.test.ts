import { expect, it } from "vitest";
import { nameFrom } from "./Welcome";

it("names a project after its thing, and never after the word app", () => {
  expect(nameFrom("A web app to keep track of lent books")).toBe("Lent books");
  expect(nameFrom("Design a small desk lamp with a button")).toBe("Small desk lamp");
  expect(nameFrom("A kitchen scale that beeps at 200 g")).toBe("Kitchen scale");
  expect(nameFrom("Make me an app for my plant watering")).toBe("Plant watering");
});
