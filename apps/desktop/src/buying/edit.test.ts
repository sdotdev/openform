import type { BuyingList, Offer, TallyLine } from "@openform/contracts";
import { describe, expect, test } from "vitest";
import {
  change,
  millionths,
  offer,
  placeOf,
  plain,
  seenAgain,
  type Typed,
  take,
  takeAll,
  waiting,
  withoutOffer,
} from "./edit";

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

describe("a price seen again", () => {
  test("is written back as it was typed", () => {
    for (const text of ["3", "3.50", "0.000001", "19.999999"]) expect(plain(millionths(text) ?? 0)).toBe(text);
  });

  test("is the user's, dated today, without steps that nobody looked at", () => {
    const old = {
      ...made(),
      delivery: 2_000_000,
      price_steps: [{ from_packs: 10, millionths: 3_000_000 }],
      brought_by: { who: "agent" as const, name: "An agent" },
    };
    const found = seenAgain(old, "4.20", "", "2027-02-01");
    expect(found).toMatchObject({
      id: old.id,
      price: { millionths: 4_200_000, currency: "GBP" },
      price_steps: [],
      seen: "2027-02-01",
      brought_by: { who: "user" },
    });
    expect(found).not.toHaveProperty("delivery");
    expect(typeof seenAgain(old, "£4", "", "2027-02-01")).toBe("string");
  });
});

test("one press takes the cheapest offer of each thing that has none", () => {
  const offer = (id: string, millionths: number, pack: number, who = "outside") =>
    ({ id, price: { millionths, currency: "GBP" }, pack, brought_by: { who } }) as Offer;
  const item = (id: string, offers: Offer[]) =>
    ({ id, name: id, each: 1, supply: { by: "bought" }, offers }) as BuyingList["items"][number];
  const list = {
    currency: "GBP",
    units: 1,
    items: [item("a", [offer("x", 100, 1), offer("y", 150, 3)]), item("b", [])],
  };
  const found = waiting(
    list as BuyingList,
    [
      { item: "a", needed: 3, cost: { from: "unknown", reason: "" } },
      { item: "b", cost: { from: "unknown", reason: "" } },
    ] as TallyLine[],
  );
  expect([...found]).toEqual([["a", "y"]]);
  expect(takeAll(list as BuyingList, found).items[0]?.chosen).toBe("y");
});

test("a big pack does not win by its price for one piece when one is needed", () => {
  const offer = (id: string, millionths: number, pack: number) =>
    ({ id, price: { millionths, currency: "GBP" }, pack, min_packs: 1, brought_by: { who: "outside" } }) as Offer;
  const offers = [
    offer("hundred", 50_000_000, 100),
    offer("one", 1_000_000, 1),
    { ...offer("similar", 1, 1), differs: "M4" },
    { ...offer("abroad", 1, 1), country: "US" },
  ];
  const list = {
    currency: "GBP",
    country: "GB",
    items: [{ id: "a", supply: { by: "bought" }, offers }],
  } as unknown as BuyingList;
  const lines = [{ item: "a", needed: 1, cost: { from: "unknown", reason: "" } }] as TallyLine[];
  expect([...waiting(list, lines)]).toEqual([["a", "one"]]);
});

test("the money follows the computer's place, and nothing is guessed without one", () => {
  expect(placeOf("en-GB")).toEqual({ country: "GB", currency: "GBP" });
  expect(placeOf("de-DE")).toEqual({ country: "DE", currency: "EUR" });
  expect(placeOf("en")).toBeUndefined();
  expect(placeOf("pt-BR")).toBeUndefined();
});
