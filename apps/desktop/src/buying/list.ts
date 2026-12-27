// What to buy, where, and what it comes to. The list is `buying.json` in the
// project folder, written by an AI or by the user, so nothing in it is trusted:
// a line that cannot be read is left out and said, and a price that is missing is
// never counted as nothing. docs/decisions/0022-buying-list.md gives the format.

export type Kind = "personal" | "business";

export interface Offer {
  seller: string;
  url: string;
  currency: string;
  /** How many pieces one pack holds. */
  pack: number;
  /** The fewest packs that the seller sends. */
  minPacks: number;
  /** The price of one pack, from so many packs on. In order, the first from 1. */
  prices: { from: number; price: number }[];
  /** For one order from this seller. Absent when unknown. */
  delivery?: number;
  /** The day the price was read. */
  seen: string;
  note?: string;
}

export interface Item {
  /** The part it is, when it is one of the project's. */
  part?: string;
  name: string;
  /** How many one product uses. */
  each: number;
  offers: Offer[];
}

/** A cost that is not a part, such as assembly or a mould. */
export interface Extra {
  name: string;
  per: "product" | "order";
  currency: string;
  low: number;
  high: number;
  source: string;
  seen: string;
}

export interface BuyingList {
  kind: Kind;
  /** How many products are to be made. */
  units: number;
  items: Item[];
  extras: Extra[];
  /** What was left out, in plain words. */
  problems: string[];
}

export interface PartLike {
  id: string;
  name: string;
  count: number;
}

type Read = Record<string, unknown>;

const object = (value: unknown): Read | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Read) : undefined;
const words = (value: unknown, most = 300) =>
  typeof value === "string" && value.trim() && value.length <= most ? value.trim() : undefined;
const money = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1e9 ? value : undefined;
const whole = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1e7 ? value : undefined;
const currency = (value: unknown) => (typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : undefined);
const day = (value: unknown) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
const list = (value: unknown, most: number): unknown[] => (Array.isArray(value) ? value.slice(0, most) : []);

function link(value: unknown): string | undefined {
  const text = words(value, 2000);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function offer(value: unknown): Offer | string {
  const read = object(value);
  if (!read) return "it is not an offer";
  const seller = words(read.seller, 100);
  const url = link(read.url);
  const code = currency(read.currency);
  const price = money(read.price);
  const seen = day(read.seen);
  if (!seller) return "no seller";
  if (!url) return "no https link";
  if (!code) return "no currency such as GBP";
  if (price === undefined) return "no price";
  if (!seen) return "no date that the price was seen";
  const pack = read.pack === undefined ? 1 : whole(read.pack);
  const minPacks = read.min_packs === undefined ? 1 : whole(read.min_packs);
  if (!pack || !minPacks) return "the pack size or smallest order is not a whole number";
  const prices = [{ from: 1, price }];
  for (const entry of list(read.breaks, 20)) {
    const from = whole(object(entry)?.packs);
    const at = money(object(entry)?.price);
    if (!from || at === undefined) return "a price break is not a number of packs and a price";
    prices.push({ from, price: at });
  }
  prices.sort((a, b) => a.from - b.from);
  const delivery = money(read.delivery);
  const note = words(read.note);
  return {
    seller,
    url,
    currency: code,
    pack,
    minPacks,
    prices,
    ...(delivery !== undefined && { delivery }),
    seen,
    ...(note && { note }),
  };
}

/** Reads the file's text. Gives the reason when nothing in it can be used. */
export function readList(text: string): BuyingList | { unreadable: string } {
  let read: Read | undefined;
  try {
    read = object(JSON.parse(text));
  } catch {
    return { unreadable: "It is not valid JSON." };
  }
  if (read?.format !== 1) return { unreadable: 'It does not say "format": 1.' };
  if (read.kind !== "personal" && read.kind !== "business") {
    return { unreadable: 'Its "kind" is neither "personal" nor "business".' };
  }
  const units = whole(read.units);
  if (!units) return { unreadable: 'Its "units" is not a number of products.' };
  const problems: string[] = [];
  const items: Item[] = [];
  list(read.items, 500).forEach((value, index) => {
    const item = object(value);
    const name = words(item?.name, 200);
    if (!item || !name) {
      problems.push(`Item ${index + 1} has no name, so it is left out.`);
      return;
    }
    const part = words(item.part, 200);
    const each = item.each === undefined ? 1 : whole(item.each);
    if (!each) {
      problems.push(`${name}: "each" is not a whole number, so it is left out.`);
      return;
    }
    const offers: Offer[] = [];
    for (const entry of list(item.offers, 20)) {
      const made = offer(entry);
      if (typeof made === "string") problems.push(`${name}: an offer is left out, because it has ${made}.`);
      else offers.push(made);
    }
    items.push({ ...(part && { part }), name, each, offers });
  });
  const extras: Extra[] = [];
  for (const value of list(read.costs, 50)) {
    const cost = object(value);
    const name = words(cost?.name, 200);
    const code = currency(cost?.currency);
    const low = money(cost?.low);
    const high = money(cost?.high);
    const source = words(cost?.source, 2000);
    const seen = day(cost?.seen);
    const per = cost?.per === "product" || cost?.per === "order" ? cost.per : undefined;
    if (!name || !code || low === undefined || high === undefined || high < low || !source || !seen || !per) {
      problems.push(`${name ?? "A cost"} is left out: it needs a range, a currency, a source, a date and "per".`);
    } else extras.push({ name, per, currency: code, low, high, source, seen });
  }
  return { kind: read.kind, units, items, extras, problems };
}

export interface Order {
  offer: Offer;
  packs: number;
  /** Pieces that arrive. At least as many as are needed. */
  pieces: number;
  cost: number;
}

/** What it costs to get at least `needed` pieces from one offer. A larger
 * price break is taken when buying up to it costs less. */
export function order(offer: Offer, needed: number): Order {
  const least = Math.max(offer.minPacks, Math.ceil(needed / offer.pack));
  const at = (packs: number) => {
    const price = offer.prices.filter((p) => p.from <= packs).at(-1)?.price ?? 0;
    return { offer, packs, pieces: packs * offer.pack, cost: packs * price };
  };
  return offer.prices
    .filter((p) => p.from > least)
    .map((p) => at(p.from))
    .reduce((best, next) => (next.cost < best.cost ? next : best), at(least));
}

export interface Line {
  name: string;
  needed: number;
  /** The cheapest way in each currency, cheapest first within it. */
  orders: Order[];
}

export interface Total {
  currency: string;
  /** The cheapest offer for each line, plus delivery and other costs at their low end. */
  low: number;
  /** The dearest of the listed offers, and other costs at their high end. */
  high: number;
  /** Sellers that give no delivery price, so it is not in the sum. */
  deliveryUnknown: string[];
}

export interface Tally {
  lines: Line[];
  totals: Total[];
  /** Parts and items with no price, so every total is only "at least". */
  unpriced: string[];
}

export function tally(found: BuyingList, parts: PartLike[]): Tally {
  const byPart = new Map(parts.map((part) => [part.id, part]));
  const lines: Line[] = found.items.map((item) => {
    const part = item.part === undefined ? undefined : byPart.get(item.part);
    // The project knows how many of its own part there are. The list may be older.
    const needed = (part?.count ?? item.each) * found.units;
    const orders = item.offers.map((o) => order(o, needed)).sort((a, b) => a.cost - b.cost);
    return { name: part?.name ?? item.name, needed, orders };
  });
  const listed = new Set(found.items.flatMap((item) => (item.part ? [item.part] : [])));
  const currencies = [
    ...new Set([
      ...lines.flatMap((l) => l.orders.map((o) => o.offer.currency)),
      ...found.extras.map((e) => e.currency),
    ]),
  ];
  // A line is summed in one currency only: the first that it has, in the list's order.
  const summedIn = (line: Line) => currencies.find((c) => line.orders.some((o) => o.offer.currency === c));
  const totals = currencies.map((code): Total => {
    let low = 0;
    let high = 0;
    const cheapest = new Map<string, number | undefined>();
    for (const line of lines) {
      if (summedIn(line) !== code) continue;
      const here = line.orders.filter((o) => o.offer.currency === code);
      const first = here[0];
      if (!first) continue;
      low += first.cost;
      high += here.at(-1)?.cost ?? first.cost;
      const { seller, delivery } = first.offer;
      const known = cheapest.get(seller);
      cheapest.set(seller, delivery === undefined ? known : Math.max(delivery, known ?? 0));
    }
    const deliveryUnknown: string[] = [];
    for (const [seller, delivery] of cheapest) {
      if (delivery === undefined) deliveryUnknown.push(seller);
      low += delivery ?? 0;
      high += delivery ?? 0;
    }
    for (const extra of found.extras.filter((e) => e.currency === code)) {
      const times = extra.per === "product" ? found.units : 1;
      low += extra.low * times;
      high += extra.high * times;
    }
    return { currency: code, low, high: Math.max(low, high), deliveryUnknown };
  });
  const unpriced = [
    ...lines.filter((l) => l.orders.length === 0).map((l) => l.name),
    ...parts.filter((part) => !listed.has(part.id)).map((part) => part.name),
  ];
  return { lines, totals, unpriced };
}

export function moneyText(amount: number, code: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

/** A price this old may well have changed. */
export const OLD_AFTER_DAYS = 30;
export const isOld = (seen: string, now: Date) => now.getTime() - Date.parse(seen) > OLD_AFTER_DAYS * 86_400_000;

/** What to ask an AI that can search the web, so that it writes the list. */
export function request(
  parts: PartLike[],
  { kind, units, country, today }: { kind: Kind; units: number; country: string; today: string },
) {
  const needed = parts.length
    ? parts.map((p) => `- ${p.name} (part "${p.id}"), ${p.count} in one product`).join("\n")
    : "- No parts are recorded yet. Read brief.md and the project's files, and list what the product needs.";
  const how =
    kind === "personal"
      ? "This is a personal project. Take the easiest way to get each thing: a large shop such as Amazon first, and a specialist shop only when the large one does not have it. Small quantities."
      : 'This is a product to be sold. Compare distributors and manufacturers. Give each seller\'s smallest order and price breaks, for made-to-order parts the quoted or published price range, and the costs of assembly, tooling, testing and packaging in "costs".';
  return `Find where to buy what this product needs, using your web search, and write the result to buying.json in this project folder. Change no other file. Do not buy anything, sign up anywhere or contact anyone.

${how}

Products to make: ${units}. Deliver to: ${country.trim() || "not said, so ask me"}. Today is ${today}.

Parts:
${needed}

Rules:
- Only give a link that you opened yourself, and only a price that you read on that page.
- Never guess or work out a price from memory. When you cannot find one, give the item with "offers": [] and say what you tried.
- Check that the thing on the page fits: size, voltage, thread, material.
- Add the small things that are easy to forget, such as screws, wire and connectors.

The form of buying.json ("part" only for a part listed above, "each" only without it, "delivery" only when the page gives it):
{
  "format": 1,
  "kind": "${kind}",
  "units": ${units},
  "items": [
    { "part": "…", "name": "…", "each": 1, "offers": [
      { "seller": "…", "url": "https://…", "currency": "GBP", "price": 0, "pack": 1, "min_packs": 1,
        "breaks": [{ "packs": 10, "price": 0 }], "delivery": 0, "seen": "${today}", "note": "…" }
    ] }
  ],
  "costs": [
    { "name": "Assembly", "per": "product", "currency": "GBP", "low": 0, "high": 0, "source": "https://…", "seen": "${today}" }
  ]
}
The zeros and "…" only show the form. Leave out whatever you did not find.`;
}
