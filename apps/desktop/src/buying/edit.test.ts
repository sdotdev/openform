import type { BuyingList } from "@openform/contracts";
import { describe, expect, test } from "vitest";
import { change, millionths, offer, type Typed, take, withoutOffer } from "./edit";

const typed: Typed = {
  shop: "Shop",
  link: "https://shop.example/a",
  price: "3.50",
  pack: "10",
  minPacks: "1",
  delivery: "",
  tax: "unknown",
  country: "gb",
  differs: "",
  maker: "",
  partNumber: "",
};
const made = () => {
  const found = offer(typed, "GBP", "2026-12-27");
  if (typeof found === "string") throw new Error(found);
  return found;
};
const list: BuyingList = { format: 1, currency: "GBP", units: 1, items: [] };

describe("a price typed by hand", () => {
  test("becomes whole millionths exactly", () => {
    expect(millionths("0.1")).toBe(100_000);
    expect(millionths("19.999999")).toBe(19_999_999);
    for (const bad of ["", "-1", "1,50", "1e3", "£3", "1.0000001"]) expect(millionths(bad)).toBeUndefined();
  });

  test("makes an offer with no field that was left empty", () => {
    expect(made()).toMatchObject({ price: { millionths: 3_500_000, currency: "GBP" }, country: "GB" });
    expect(made()).not.toHaveProperty("delivery");
    expect(made()).not.toHaveProperty("differs");
  });

  test("says what is wrong", () => {
    for (const wrong of [{ link: "http://shop.example" }, { pack: "0" }, { country: "Britain" }, { shop: " " }]) {
      expect(typeof offer({ ...typed, ...wrong }, "GBP", "2026-12-27")).toBe("string");
    }
  });
});

describe("changing the list", () => {
  test("adds the item of a part once, and drops a taken offer with its removal", () => {
    const which = { part: "lid", name: "Lid" };
    const one = made();
    let next = change(list, which, (item) => take({ ...item, offers: [one] }, one.id));
    next = change(next, which, (item) => withoutOffer(item, one.id));
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.offers).toEqual([]);
    expect(next.items[0]).not.toHaveProperty("chosen");
  });
});
