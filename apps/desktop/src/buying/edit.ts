// Changes to a buying list, made by hand. openform does every sum in the core,
// so nothing here adds money up.

import type { BuyingItem, BuyingList, Money, Offer, TallyLine, Tax } from "@openform/contracts";

/** "3.50" as whole millionths, without going through a fraction. Nothing when it is not a price. */
export function millionths(text: string): number | undefined {
  const found = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!found) return undefined;
  const [, whole = "", part = ""] = found;
  return Number(whole) * 1_000_000 + Number(part.padEnd(6, "0"));
}

export function moneyText({ millionths: amount, currency }: Money) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      // Screws can cost a fraction of a penny each.
      maximumFractionDigits: 6,
    }).format(amount / 1_000_000);
  } catch {
    return `${amount / 1_000_000} ${currency}`;
  }
}

/** An amount as it is typed: 3500000 is "3.50". */
export function plain(amount: number): string {
  const part = String(amount % 1_000_000)
    .padStart(6, "0")
    .replace(/0+$/, "");
  const whole = Math.floor(amount / 1_000_000);
  return part ? `${whole}.${part.padEnd(2, "0")}` : String(whole);
}

/**
 * An offer whose price the user has looked at again today, or what is wrong
 * with what was typed. It is then the user's own. Price steps go, because
 * nobody has looked at them again, and a date must not say otherwise.
 */
export function seenAgain(old: Offer, price: string, delivery: string, today: string): Offer | string {
  const amount = millionths(price);
  if (amount === undefined) return "Write the price like 3.50, with no currency sign.";
  const sent = delivery.trim() ? millionths(delivery) : undefined;
  if (delivery.trim() && sent === undefined) return "Write the delivery like 2.50, or leave it empty.";
  const { delivery: _, ...rest } = old;
  return {
    ...rest,
    price: { ...old.price, millionths: amount },
    ...(sent !== undefined && { delivery: sent }),
    price_steps: [],
    seen: today,
    brought_by: { who: "user" },
  };
}

export const newId = () => crypto.randomUUID();

/** The item of a line, or a new one for a part that the list does not name yet. */
export interface Which {
  item?: string;
  part?: string;
  name: string;
}

/** The list with one item changed. The item is added when it is not there. */
export function change(list: BuyingList, which: Which, how: (item: BuyingItem) => BuyingItem): BuyingList {
  const at = list.items.findIndex((i) => (which.item ? i.id === which.item : i.part === which.part));
  const found = list.items[at] ?? {
    id: newId(),
    ...(which.part !== undefined && { part: which.part }),
    name: which.name,
    each: 1,
    supply: { by: "bought" as const },
    offers: [],
  };
  const items = [...list.items];
  items.splice(at < 0 ? items.length : at, 1, how(found));
  return { ...list, items };
}

export function withoutOffer(item: BuyingItem, id: string): BuyingItem {
  const { chosen, ...rest } = item;
  return { ...rest, offers: item.offers.filter((o) => o.id !== id), ...(chosen && chosen !== id && { chosen }) };
}

export function take(item: BuyingItem, id: string | undefined): BuyingItem {
  const { chosen: _, ...rest } = item;
  return id === undefined ? rest : { ...rest, chosen: id };
}

/** What ordering `needed` pieces comes to, as the core's `order` works it out. */
function orderCost(o: Offer, needed: number) {
  const steps = o.price_steps ?? [];
  const least = Math.max(Math.ceil(needed / Math.max(o.pack, 1)), o.min_packs ?? 1);
  const price = (packs: number) =>
    steps.filter((s) => s.from_packs <= packs).sort((a, b) => b.from_packs - a.from_packs)[0]?.millionths ??
    o.price.millionths;
  // Buying up to the next step can cost less than buying just enough.
  const more = steps.map((s) => s.from_packs).filter((from) => from > least);
  return Math.min(...[least, ...more].map((packs) => packs * price(packs)));
}

/**
 * For each thing without a price, the offer to take from those that wait: the one
 * that costs least to order for what is needed, in the list's currency. An offer brought by an agent
 * counts only once the user takes it, and this is what one press takes.
 */
export function waiting(list: BuyingList, lines: TallyLine[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of lines) {
    const item = list.items.find((i) => i.id === line.item);
    if (line.cost.from !== "unknown" || !item || item.supply.by !== "bought" || item.chosen) continue;
    const cost = (o: Offer) => orderCost(o, line.needed) + (o.delivery ?? 0);
    const [best] = item.offers
      // As the core's `open`: a substitute or another country's offer is for the user to choose by itself.
      .filter((o) => o.brought_by.who !== "user" && !o.differs && o.price.currency === list.currency)
      .filter((o) => !list.country || !o.country || o.country === list.country)
      .sort((a, b) => cost(a) - cost(b));
    if (best) found.set(item.id, best.id);
  }
  return found;
}

export const takeAll = (list: BuyingList, found: Map<string, string>): BuyingList => ({
  ...list,
  items: list.items.map((i) => (found.has(i.id) ? take(i, found.get(i.id)) : i)),
});

export interface Typed {
  shop: string;
  link: string;
  price: string;
  pack: string;
  minPacks: string;
  delivery: string;
  tax: Tax;
  country: string;
  differs: string;
  maker: string;
  partNumber: string;
}

const count = (text: string) => (/^\d{1,7}$/.test(text.trim()) ? Number(text) : 0);

/** An offer from what was typed, or what is wrong with it, in words. */
export function offer(typed: Typed, currency: string, today: string): Offer | string {
  const shop = typed.shop.trim();
  if (!shop) return "Say which shop it is.";
  let link: URL;
  try {
    link = new URL(typed.link.trim());
  } catch {
    return "The link is not a web address. It starts with https://";
  }
  if (link.protocol !== "https:" || link.username || link.password) return "The link has to be a plain https one.";
  const price = millionths(typed.price);
  if (price === undefined) return "Write the price like 3.50, with no currency sign.";
  const pack = count(typed.pack);
  const minPacks = count(typed.minPacks);
  if (!pack || !minPacks) return "The pack and the smallest order are whole numbers, 1 or more.";
  const delivery = typed.delivery.trim() ? millionths(typed.delivery) : undefined;
  if (typed.delivery.trim() && delivery === undefined) return "Write the delivery like 2.50, or leave it empty.";
  const country = typed.country.trim().toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) return "The country is two letters, such as GB.";
  const more = {
    country,
    differs: typed.differs.trim(),
    maker: typed.maker.trim(),
    part_number: typed.partNumber.trim(),
  };
  return {
    id: newId(),
    shop,
    link: link.href,
    price: { millionths: price, currency },
    pack,
    min_packs: minPacks,
    price_steps: [],
    ...(delivery !== undefined && { delivery }),
    tax: typed.tax,
    ...Object.fromEntries(Object.entries(more).filter(([, value]) => value)),
    seen: today,
    brought_by: { who: "user" },
  };
}

const EURO = new Set("AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK".split(" "));
const OWN: Record<string, string> = { GB: "GBP", US: "USD", CA: "CAD", AU: "AUD", NZ: "NZD", IN: "INR", JP: "JPY" };

/** Where the computer says it is, as "en-GB" does, and the money there. Nothing when it does not say. */
export function placeOf(language: string): { country: string; currency: string } | undefined {
  const country = /-([A-Z]{2})\b/.exec(language)?.[1];
  const currency = country && (EURO.has(country) ? "EUR" : OWN[country]);
  return country && currency ? { country, currency } : undefined;
}
