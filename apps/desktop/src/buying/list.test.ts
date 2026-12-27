import { describe, expect, test } from "vitest";
import { type BuyingList, isOld, order, readList, request, tally } from "./list";

const offer = { seller: "Shop", url: "https://shop.example/a", currency: "GBP", price: 4, seen: "2026-12-27" };
const file = (items: unknown[], more: object = {}) =>
  JSON.stringify({ format: 1, kind: "personal", units: 1, items, ...more });
const read = (text: string) => {
  const found = readList(text);
  if ("unreadable" in found) throw new Error(found.unreadable);
  return found;
};
const parts = [
  { id: "servo", name: "Servo", count: 2 },
  { id: "lid", name: "Lid", count: 1 },
];

describe("reading the list", () => {
  test("an offer without a price, a date or a safe link is left out and said", () => {
    const bad = [
      { ...offer, price: undefined },
      { ...offer, price: -1 },
      { ...offer, seen: "yesterday" },
      { ...offer, url: "http://shop.example" },
      { ...offer, url: "javascript:alert(1)" },
      { ...offer, url: "https://me:pass@shop.example" },
    ];
    const found = read(file([{ name: "Servo", offers: bad }]));
    expect(found.items[0]?.offers).toEqual([]);
    expect(found.problems).toHaveLength(bad.length);
  });

  test("a file of another shape gives a reason", () => {
    for (const text of ["", "[]", "{}", '{"format":1,"kind":"other"}']) {
      expect(readList(text)).toHaveProperty("unreadable");
    }
  });

  test("a cost needs a range, a source and a date", () => {
    const cost = {
      name: "Assembly",
      per: "product",
      currency: "GBP",
      low: 2,
      high: 3,
      source: "quote",
      seen: "2026-12-27",
    };
    const found = read(file([], { costs: [cost, { ...cost, high: 1 }, { ...cost, source: "" }] }));
    expect(found.extras).toHaveLength(1);
    expect(found.problems).toHaveLength(2);
  });
});

describe("ordering", () => {
  const one = read(
    file([{ name: "Screw", offers: [{ ...offer, pack: 10, min_packs: 2, breaks: [{ packs: 5, price: 1 }] }] }]),
  ).items[0]?.offers[0];

  test("whole packs, and never fewer than the seller sends", () => {
    if (!one) throw new Error("no offer");
    expect(order(one, 1)).toMatchObject({ packs: 5, cost: 5 });
    expect(order({ ...one, prices: [{ from: 1, price: 4 }] }, 1)).toMatchObject({ packs: 2, pieces: 20, cost: 8 });
    expect(order({ ...one, prices: [{ from: 1, price: 4 }] }, 21)).toMatchObject({ packs: 3, cost: 12 });
  });
});

describe("the total", () => {
  const found: BuyingList = read(
    file(
      [
        {
          part: "servo",
          name: "Old name",
          offers: [
            { ...offer, delivery: 3 },
            { ...offer, seller: "Dear", price: 6 },
          ],
        },
        { name: "Glue", offers: [] },
      ],
      { units: 3 },
    ),
  );

  test("takes counts from the project, times the products, with delivery once", () => {
    const sum = tally(found, parts);
    expect(sum.lines[0]).toMatchObject({ name: "Servo", needed: 6 });
    expect(sum.totals).toEqual([{ currency: "GBP", low: 27, high: 39, deliveryUnknown: [] }]);
  });

  test("names what has no price, so that the total is not taken for all of it", () => {
    expect(tally(found, parts).unpriced).toEqual(["Glue", "Lid"]);
  });

  test("never adds two currencies", () => {
    const two = read(
      file([
        { name: "A", offers: [offer] },
        { name: "B", offers: [{ ...offer, currency: "USD" }] },
      ]),
    );
    expect(tally(two, []).totals.map((t) => [t.currency, t.low])).toEqual([
      ["GBP", 4],
      ["USD", 4],
    ]);
  });
});

test("a price gets old", () => {
  expect(isOld("2026-12-01", new Date("2026-12-27"))).toBe(false);
  expect(isOld("2026-11-01", new Date("2026-12-27"))).toBe(true);
});

test("the request names the parts and differs for a business", () => {
  const ask = (kind: "personal" | "business") => request(parts, { kind, units: 5, country: "UK", today: "2026-12-27" });
  expect(ask("personal")).toContain('Servo (part "servo"), 2 in one product');
  expect(ask("personal")).toContain("Amazon");
  expect(ask("business")).toContain("price breaks");
});
