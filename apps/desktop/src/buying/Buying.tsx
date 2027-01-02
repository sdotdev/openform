// What to buy for this product and what it comes to. The sum is the core's. It
// has no frame of its own.

import type { BuyingItem, BuyingList, Buying as Found, Offer, Part, TallyLine, Tax } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { type FormEvent, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { PartPicture } from "../cad/PartPicture";
import { useProject } from "../context";
import { KeptContext, useKept } from "../kept";
import { openOffer, send } from "../transport";
import {
  change,
  millionths,
  moneyText,
  newId,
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
import { Look } from "./Look";
import { Selling } from "./Selling";

function useBuying() {
  const { opened, session } = useProject();
  const id = opened.project.manifest.id;
  // What was read last is shown at once on coming back, and read again behind it.
  const [found, setFound] = useKept<Found | undefined>("buying:found", undefined);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const read = useCallback(async () => {
    const result = await send({ command: "read_buying", args: { project_id: id } });
    if (result.result === "failed") return setProblem(result.error.message);
    if (result.answer.answer !== "buying") return;
    setFound(result.answer.value);
    for (const notice of result.answer.value.notices ?? []) session.tell(notice);
    setProblem("");
  }, [id, session, setFound]);
  // The parts may have changed here, and the file in another program.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed part changes the sum.
  useEffect(() => {
    void read();
    const look = () => void read();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [read, opened.project.parts]);
  const save = async (list: BuyingList) => {
    setSaving(true);
    const based_on = found?.revision;
    const result = await send({
      command: "save_buying",
      args: { project_id: id, list, ...(based_on !== undefined && { based_on }) },
    });
    setSaving(false);
    if (result.result === "done" && result.answer.answer === "buying") {
      setFound(result.answer.value);
      for (const notice of result.answer.value.notices ?? []) session.tell(notice);
      setProblem("");
      return true;
    }
    if (result.result === "failed") {
      if (result.error.code === "conflict") await read();
      setProblem(
        result.error.code === "conflict"
          ? "buying.json changed in the folder, so your change was not saved. It is shown as it is now."
          : result.error.message,
      );
    }
    return false;
  };
  return { found, problem, saving, save, read };
}

type Save = (list: BuyingList) => Promise<boolean>;

/** The computer's own day, as 2026-12-27. */
const today = () => new Date().toLocaleDateString("sv-SE");

function Field({
  label,
  value,
  onChange,
  width = "w-32",
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  width?: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1 ${width}`}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Changes only when one of the three saved values does. */
const settingsKey = (list: BuyingList | undefined) =>
  `${list?.currency ?? ""} ${list?.country ?? ""} ${list?.units ?? ""}`;

function Settings({ list, save, locked }: { list: BuyingList | undefined; save: Save; locked: boolean }) {
  const saved = settingsKey(list);
  const kept = useContext(KeptContext);
  const [currency, setCurrency] = useKept(`buy:currency:${saved}`, list?.currency ?? "");
  const [country, setCountry] = useKept(`buy:country:${saved}`, list?.country ?? "");
  const [units, setUnits] = useKept(`buy:units:${saved}`, String(list?.units ?? 1));
  const [wrong, setWrong] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const code = currency.trim().toUpperCase();
    const place = country.trim().toUpperCase();
    const many = Number(units);
    if (!/^[A-Z]{3}$/.test(code)) return setWrong("The currency is three letters, such as GBP.");
    if (place && !/^[A-Z]{2}$/.test(place)) return setWrong("The country is two letters, such as GB.");
    if (!Number.isInteger(many) || many < 1 || many > 1_000_000) return setWrong("Say how many to make, 1 or more.");
    setWrong("");
    const { country: _, ...rest } = list ?? { format: 1, items: [] };
    void save({ ...rest, currency: code, units: many, ...(place && { country: place }) }).then((done) => {
      if (!done) return;
      // What was typed is saved now. Kept on, it would come back when these values do.
      for (const name of ["currency", "country", "units"]) kept.delete(`buy:${name}:${saved}`);
    });
  };
  const form = (
    <form aria-label="Currency, country and number" onSubmit={submit} className="flex flex-wrap items-start gap-2">
      <Field label="Currency" value={currency} onChange={setCurrency} hint="Three letters, such as GBP" width="w-40" />
      <Field label="Country" value={country} onChange={setCountry} hint="Two letters, such as GB" width="w-36" />
      <Field label="How many to make" value={units} onChange={setUnits} />
      <Button type="submit" variant="outline" disabled={locked} className="mt-4.5">
        {list ? "Change" : "Start the list"}
      </Button>
      {wrong && (
        <p role="alert" className="w-full">
          {wrong}
        </p>
      )}
    </form>
  );
  if (!list) return form;
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">
        {[list.currency, list.country, `${list.units} ${list.units === 1 ? "product" : "products"}`]
          .filter(Boolean)
          .join(" · ")}
      </summary>
      <div className="pt-2">{form}</div>
    </details>
  );
}

const EMPTY: Typed = {
  shop: "",
  link: "",
  price: "",
  pack: "1",
  minPacks: "1",
  delivery: "",
  tax: "unknown",
  country: "",
  differs: "",
  maker: "",
  partNumber: "",
};

function AddOffer({
  line,
  currency,
  add,
  locked,
}: {
  /** Which line it is for, to keep what is half typed. */
  line: string;
  currency: string;
  add: (o: Offer) => Promise<boolean>;
  locked: boolean;
}) {
  const [typed, setTyped] = useKept(`buy:offer:${line}`, EMPTY);
  const [wrong, setWrong] = useState("");
  const tax = useId();
  const set = (field: keyof Typed) => (value: string) => setTyped((t) => ({ ...t, [field]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const made = offer(typed, currency, today());
    if (typeof made === "string") return setWrong(made);
    setWrong("");
    void add(made).then((saved) => saved && setTyped(EMPTY));
  };
  return (
    <form aria-label="Add a price" onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
      <Field label="Shop" value={typed.shop} onChange={set("shop")} />
      <Field label="Link" value={typed.link} onChange={set("link")} width="w-64" />
      <Field label={`Price of a pack (${currency})`} value={typed.price} onChange={set("price")} width="w-36" />
      <Field label="Pieces in a pack" value={typed.pack} onChange={set("pack")} />
      <Field label="Fewest packs" value={typed.minPacks} onChange={set("minPacks")} />
      <Field label="Delivery, if known" value={typed.delivery} onChange={set("delivery")} />
      <div className="flex w-32 flex-col gap-1">
        <Label htmlFor={tax}>Tax</Label>
        <select
          id={tax}
          className="h-8 rounded-lg border border-input bg-background px-2"
          value={typed.tax}
          onChange={(e) => set("tax")(e.target.value as Tax)}
        >
          <option value="unknown">Not known</option>
          <option value="included">In the price</option>
          <option value="not_included">Comes on top</option>
        </select>
      </div>
      <Field label="Country of price" value={typed.country} onChange={set("country")} />
      <Field label="Maker" value={typed.maker} onChange={set("maker")} />
      <Field label="Part number" value={typed.partNumber} onChange={set("partNumber")} />
      <Field label="If only similar, what differs" value={typed.differs} onChange={set("differs")} width="w-64" />
      <Button type="submit" disabled={locked}>
        Add the price
      </Button>
      {wrong && (
        <p role="alert" className="w-full">
          {wrong}
        </p>
      )}
    </form>
  );
}

function SeenAgain({ old, put, locked }: { old: Offer; put: (o: Offer) => Promise<boolean>; locked: boolean }) {
  // Keyed by what it starts from, so that what was typed does not come back over a later price.
  const key = `buy:again:${old.id}:${old.seen}:${old.price.millionths}:${old.delivery ?? ""}`;
  const kept = useContext(KeptContext);
  const [price, setPrice] = useKept(`${key}:price`, plain(old.price.millionths));
  const [delivery, setDelivery] = useKept(`${key}:delivery`, old.delivery === undefined ? "" : plain(old.delivery));
  const [open, setOpen] = useKept(`${key}:open`, false);
  const [wrong, setWrong] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const made = seenAgain(old, price, delivery, today());
    if (typeof made === "string") return setWrong(made);
    setWrong("");
    void put(made).then((done) => {
      if (done) for (const name of ["price", "delivery", "open"]) kept.delete(`${key}:${name}`);
    });
  };
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">Seen it again at {old.shop}</summary>
      <form aria-label="Seen again" onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
        <Field label={`Price of a pack today (${old.price.currency})`} value={price} onChange={setPrice} width="w-48" />
        <Field label="Delivery today, if known" value={delivery} onChange={setDelivery} width="w-44" />
        <Button type="submit" variant="outline" disabled={locked}>
          Save as seen today
        </Button>
        {old.price_steps.length > 0 && (
          <p className="w-full text-muted-foreground">
            This also takes away its prices for larger orders, which you have not seen again.
          </p>
        )}
        {wrong && (
          <p role="alert" className="w-full">
            {wrong}
          </p>
        )}
      </form>
    </details>
  );
}

/** The host as the browser will see it, so that a name made to look like another shows as what it is. */
function host(link: string) {
  try {
    return new URL(link).host;
  } catch {
    return undefined;
  }
}

function Link({ to, offer, read }: { to: string; offer: string; read: () => Promise<void> }) {
  const [said, setSaid] = useState("");
  const id = useProject().opened.project.manifest.id;
  const shop = host(to);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="font-mono text-xs break-all select-text">{to}</p>
      {shop && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setSaid("");
            openOffer(id, offer, to).catch(async (why) => {
              // The list may have changed under the screen, so show what it holds now.
              await read();
              setSaid(String(why));
            });
          }}
        >
          Open {shop}
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() =>
          void navigator.clipboard.writeText(to).then(
            () => setSaid("Copied."),
            () => setSaid("Select the link and copy it yourself."),
          )
        }
      >
        Copy link
      </Button>
      <span role="status" className="text-xs">
        {said}
      </span>
    </div>
  );
}

function broughtBy({ brought_by }: Offer) {
  switch (brought_by.who) {
    case "user":
      return "In the file as added by hand";
    case "agent":
      return `Proposed by ${brought_by.name}`;
    // It may have been the user, so nobody is named.
    case "outside":
      return "Added in the file while an agent was working, so it counts only once you take it";
  }
}

function costText(line: TallyLine) {
  const { cost } = line;
  switch (cost.from) {
    case "offer":
      return moneyText(cost.cost);
    case "printed":
      return `${moneyText(cost.cost)} of filament`;
    case "have":
      return "You have it";
    case "unknown":
      return "No price";
  }
}

function Line({
  line,
  part,
  item,
  offered,
  list,
  old,
  elsewhere,
  mine,
  added,
  save,
  locked,
  read,
}: {
  line: TallyLine;
  part: Part | undefined;
  item: BuyingItem | undefined;
  /** The cheapest offer that was found and waits to be taken. */
  offered: string | undefined;
  list: BuyingList;
  old: string[];
  elsewhere: string[];
  /** Offers added in this window. */
  mine: Set<string>;
  added: (id: string) => void;
  save: Save;
  locked: boolean;
  read: () => Promise<void>;
}) {
  const key = line.part ?? line.item ?? "";
  const [filament, setFilament] = useKept(`buy:filament:${key}`, "");
  const [open, setOpen] = useKept(`buy:open:${key}`, false);
  // An offer that waits for the user to take it, or not, is not folded away.
  const waits = item?.offers.some((o) => o.brought_by.who !== "user" && item.chosen !== o.id) ?? false;
  const [shown, setShown] = useKept<boolean | undefined>(`buy:line:${key}`, undefined);
  const [wrong, setWrong] = useState("");
  const supply = item?.supply.by ?? "bought";
  const supplyId = useId();
  const edit = (how: (item: BuyingItem) => BuyingItem) =>
    save(
      change(
        list,
        { ...(line.item && { item: line.item }), ...(line.part && { part: line.part }), name: line.name },
        how,
      ),
    );
  const picked = line.cost.from === "offer" ? line.cost.offer : undefined;
  const best = item?.offers.find((o) => o.id === offered);
  const shopOf = (id: string) => item?.offers.find((o) => o.id === id)?.shop;
  return (
    <li className="py-2">
      <details data-line open={shown ?? waits} onToggle={(e) => setShown(e.currentTarget.open)}>
        <summary className="flex cursor-pointer items-center gap-3 rounded-md px-1 py-1 hover:bg-accent">
          <span className="self-center">
            <PartPicture part={part} />
          </span>
          <span className="min-w-0 flex-1 self-center break-words font-medium">
            {line.name} <span className="text-muted-foreground">× {line.needed}</span>
          </span>
          {item?.offers.some((o) => old.includes(o.id)) && (
            <span className="text-xs text-status-warn">may have changed</span>
          )}
          <span className="tabular-nums">{best ? `${moneyText(best.price)} found` : costText(line)}</span>
        </summary>
        <div className="pt-2 pl-1">
          {line.cost.from === "unknown" && <p className="text-muted-foreground">{line.cost.reason}</p>}
          {line.cheaper && (
            <p>
              {shopOf(line.cheaper.offer)} would be {moneyText(line.cheaper.saves)} cheaper for this, before delivery.
              openform keeps to fewer shops unless you take it.
            </p>
          )}
          <ul className="mt-1 flex flex-col gap-2">
            {item?.offers.map((o) => (
              <li key={o.id} className="rounded-2xl bg-muted/50 p-3">
                <p>
                  <strong>{o.shop}</strong>: {moneyText(o.price)} for {o.pack}
                  {o.min_packs > 1 && `, at least ${o.min_packs} packs`}
                  {o.delivery !== undefined && `, delivery ${moneyText({ ...o.price, millionths: o.delivery })}`}
                  {o.id === picked && line.cost.from === "offer" && (
                    <strong>
                      {" "}
                      · counted: {line.cost.packs} {line.cost.packs === 1 ? "pack" : "packs"}, {line.cost.pieces} pieces
                    </strong>
                  )}
                </p>
                <p className="text-muted-foreground">
                  {mine.has(o.id) ? "You added this" : broughtBy(o)}. Seen {o.seen}
                  {old.includes(o.id) && <strong className="text-status-warn">, may have changed</strong>}.
                  {o.country && ` For ${o.country}.`}
                  {o.tax === "not_included" && " Tax comes on top."}
                  {(o.maker || o.part_number) && ` ${[o.maker, o.part_number].filter(Boolean).join(" ")}.`}
                </p>
                {o.differs && <p>Only similar: {o.differs}</p>}
                {elsewhere.includes(o.id) && <p>This price is for another country than yours.</p>}
                <Link to={o.link} offer={o.id} read={read} />
                {/* A proposal is taken first, so that changing it cannot be what takes it. */}
                {(o.brought_by.who === "user" || item.chosen === o.id) && (
                  <SeenAgain
                    // Made anew when another program changes what it starts from.
                    key={`${o.seen}:${o.price.millionths}:${o.delivery ?? ""}`}
                    old={o}
                    locked={locked}
                    put={(made) =>
                      edit((i) => ({ ...i, offers: i.offers.map((other) => (other.id === made.id ? made : other)) }))
                    }
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  {item.chosen === o.id ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={locked}
                      onClick={() => void edit((i) => take(i, undefined))}
                    >
                      Stop taking this one
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={locked}
                      onClick={() => void edit((i) => take(i, o.id))}
                    >
                      {/* The counted one is taken already, until another becomes cheaper. */}
                      {o.id === picked && line.cost.from === "offer" ? "Always count this one" : "Take this one"}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={locked}
                    onClick={() => void edit((i) => withoutOffer(i, o.id))}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={supplyId}>How you get it</Label>
              <select
                id={supplyId}
                aria-label={`How you get ${line.name}`}
                className="h-8 rounded-lg border border-input bg-background px-2"
                value={supply}
                disabled={locked}
                onChange={(e) => {
                  const by = e.target.value as "bought" | "have" | "printed";
                  void edit((i) => ({ ...i, supply: { by } }));
                }}
              >
                <option value="bought">Buy it</option>
                <option value="have">I have it</option>
                {line.part && <option value="printed">Print it</option>}
              </select>
            </div>
            {item?.supply.by === "printed" && (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const amount = millionths(filament);
                  if (amount === undefined) return setWrong("Write the price like 20 or 19.50.");
                  setWrong("");
                  void edit((i) => ({
                    ...i,
                    supply: { by: "printed", per_kg: { millionths: amount, currency: list.currency } },
                  }));
                }}
              >
                <Field
                  label={`Filament, ${list.currency} for 1 kg`}
                  value={filament}
                  onChange={setFilament}
                  width="w-44"
                />
                <Button type="submit" variant="outline" disabled={locked}>
                  Use this price
                </Button>
              </form>
            )}
          </div>
          {item?.supply.by === "printed" && item.supply.per_kg && (
            <p className="text-muted-foreground">Filament at {moneyText(item.supply.per_kg)} a kilogram.</p>
          )}
          {wrong && <p role="alert">{wrong}</p>}
          {supply === "bought" && (
            <details className="mt-1" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
              <summary className="cursor-pointer">Add a price for {line.name}</summary>
              <AddOffer
                line={key}
                currency={list.currency}
                locked={locked}
                add={(o) => {
                  added(o.id);
                  return edit((i) => ({ ...i, offers: [...i.offers, o] }));
                }}
              />
            </details>
          )}
        </div>
      </details>
    </li>
  );
}

function AddItem({ list, save, locked }: { list: BuyingList; save: Save; locked: boolean }) {
  const [name, setName] = useKept("buy:item:name", "");
  const [each, setEach] = useKept("buy:item:each", "1");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const many = Number(each);
    if (!name.trim() || !Number.isInteger(many) || many < 1 || many > 1_000_000) return;
    const item: BuyingItem = {
      id: newId(),
      name: name.trim(),
      each: many,
      supply: { by: "bought" },
      offers: [],
    };
    void save({ ...list, items: [...list.items, item] }).then((saved) => saved && setName(""));
  };
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">Add something else, such as screws</summary>
      <form aria-label="Add something to buy" onSubmit={submit} className="flex flex-wrap items-end gap-2 pt-2">
        <Field label="What it is" value={name} onChange={setName} width="w-64" />
        <Field label="For one product" value={each} onChange={setEach} />
        <Button type="submit" variant="outline" disabled={locked}>
          Add to the list
        </Button>
      </form>
    </details>
  );
}

function Total({
  found,
  list,
  save,
  locked,
}: {
  found: Found;
  list: BuyingList;
  save: Save;
  locked: boolean;
}): ReactNode {
  const { totals, unpriced, gone } = found.tally;
  const offered = waiting(list, found.tally.lines);
  return (
    <section aria-label="Total" className="rounded-2xl bg-muted/50 p-4">
      {totals.length === 0 && offered.size === 0 && <p>Nothing is priced yet.</p>}
      {offered.size > 0 && (
        <div className="grid justify-items-start gap-2 pb-2">
          <p>
            Prices were found for {offered.size} {offered.size === 1 ? "thing" : "things"}. They count once you take
            them.
          </p>
          <Button size="sm" disabled={locked} onClick={() => void save(takeAll(list, offered))}>
            Take the cheapest of each
          </Button>
        </div>
      )}
      {totals.map((total) => (
        <p key={total.money.currency} className="text-2xl font-medium tabular-nums">
          {total.at_least ? "At least " : ""}
          {moneyText(total.money)}
        </p>
      ))}
      {unpriced > 0 && (
        <p>
          {unpriced} {unpriced === 1 ? "thing has" : "things have"} no price.
        </p>
      )}
      {gone.length > 0 && <p>Not counted, because the part is gone: {gone.join(", ")}.</p>}
      <p className="text-muted-foreground">
        For {list.units} {list.units === 1 ? "product" : "products"}. openform has not checked these prices, and buys
        nothing.
      </p>
      <details>
        <summary className="cursor-pointer text-muted-foreground">About this total</summary>
        <div className="text-muted-foreground">
          {totals.map((total) => (
            <div key={total.money.currency}>
              {total.delivery_unknown.length > 0 && (
                <p>Delivery is not known for {total.delivery_unknown.join(", ")}.</p>
              )}
              {total.tax_on_top && <p>Tax comes on top of some of these prices.</p>}
              {total.tax_unknown && <p>For some prices nobody knows whether tax is in them.</p>}
            </div>
          ))}
          <p>These prices were seen on a page by whoever added them.</p>
        </div>
      </details>
    </section>
  );
}

export function Buying() {
  const { opened } = useProject();
  const { found, problem, saving, save, read } = useBuying();
  const [mine, setMine] = useKept("buy:mine", new Set<string>());
  const readOnly = opened.access.mode === "read_only";
  const locked = readOnly || saving;
  const list = found?.list;
  // The list starts by itself where the computer says which money is used, so that prices can be looked for.
  const started = useRef(false);
  useEffect(() => {
    const place = placeOf(navigator.language);
    if (!found || found.list || readOnly || started.current || !place || !opened.project.parts.length) return;
    started.current = true;
    void save({ format: 1, units: 1, items: [], ...place });
  });
  const offered = list && found ? waiting(list, found.tally.lines) : new Map<string, string>();
  const unlooked = !!found?.tally.lines.some((line) => {
    const item = list?.items.find((i) => i.id === line.item);
    return line.cost.from === "unknown" && (!item || (item.supply.by === "bought" && !item.offers.length));
  });
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      {problem && (
        <div role="alert" className="rounded-lg border-2 border-status-warn p-3">
          <p>{problem}</p>
          <Button variant="outline" onClick={() => void read()}>
            Read the list again
          </Button>
        </div>
      )}
      {found && (
        <>
          {list && <Total save={save} locked={locked} found={found} list={list} />}
          <Settings key={settingsKey(list)} list={list} save={save} locked={locked} />
          {list && <Look projectId={opened.project.manifest.id} locked={locked} read={read} unlooked={unlooked} />}
          {!list && <p>Say what you pay in, and openform starts a list. Then add the prices you find.</p>}
          {list && (
            <>
              <ul className="divide-y">
                {found.tally.lines.map((line) => (
                  <Line
                    read={read}
                    key={line.item ?? line.part}
                    line={line}
                    part={opened.project.parts.find((p) => p.id === line.part)}
                    item={list.items.find((i) => i.id === line.item)}
                    offered={line.item ? offered.get(line.item) : undefined}
                    list={list}
                    old={found.tally.old}
                    elsewhere={found.tally.elsewhere}
                    mine={mine}
                    added={(id) => setMine((all) => new Set(all).add(id))}
                    save={save}
                    locked={locked}
                  />
                ))}
              </ul>
              <AddItem list={list} save={save} locked={locked} />
              <Selling list={list} batches={found.batches ?? []} save={save} locked={locked} />
            </>
          )}
        </>
      )}
    </div>
  );
}
