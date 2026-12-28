// What it costs to make many to sell. The user says the costs that are not parts,
// and the core adds them up. Nothing here adds money, and nothing is estimated.

import type { BuyingList, Money, SellingBatch, SellingCost, SellingCostKind, SellingHow } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { type FormEvent, useId, useState } from "react";
import { useKept } from "../kept";
import { millionths, moneyText, newId } from "./edit";

type Save = (list: BuyingList) => Promise<boolean>;

const KINDS: Record<SellingCostKind, string> = {
  assembly: "Assembly",
  testing: "Testing",
  packaging: "Packaging",
  freight: "Freight",
  board_assembly: "Circuit board assembly",
  duty: "Duty",
  certification: "Certification",
  tooling: "Tooling",
  other: "Something else",
};

const HOWS: Record<SellingHow["how"], string> = {
  each: "For each one",
  time: "Work at an hourly rate",
  batch: "A quote for one batch size",
  once: "Paid one time",
  nothing: "There is no such cost",
};

const MOST = 1_000_000;
const counts = (text: string) => {
  const many = Number(text.trim());
  return Number.isInteger(many) && many >= 1 && many <= MOST ? many : undefined;
};

/** "100, 1000" as batch sizes, or what is wrong with it. */
export function sizes(text: string): number[] | string {
  const all = text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(counts);
  if (all.length === 0 || all.length > 6 || all.some((n) => n === undefined))
    return "Write 1 to 6 batch sizes, such as 100, 1000.";
  return [...new Set(all as number[])].sort((a, b) => a - b);
}

export interface TypedCost {
  kind: SellingCostKind;
  how: SellingHow["how"];
  amount: string;
  currency: string;
  seconds: string;
  units: string;
  note: string;
  link: string;
}

/** A cost as the list holds it, or what is wrong with what was typed. */
export function cost(typed: TypedCost, today: string): SellingCost | string {
  const amount = millionths(typed.amount);
  const currency = typed.currency.trim().toUpperCase();
  const note = typed.note.trim();
  const link = typed.link.trim();
  if (typed.how !== "nothing") {
    if (amount === undefined) return "Write the amount like 3.50, with no currency sign.";
    if (!/^[A-Z]{3}$/.test(currency)) return "The currency is three letters, such as GBP.";
  }
  if (link && !link.startsWith("https://")) return "A link starts with https://.";
  const money: Money = { millionths: amount ?? 0, currency };
  let how: SellingHow;
  if (typed.how === "nothing") how = { how: "nothing" };
  else if (typed.how === "each") how = { how: "each", amount: money };
  else if (typed.how === "once") how = { how: "once", total: money };
  else if (typed.how === "time") {
    const seconds = counts(typed.seconds);
    if (seconds === undefined) return "Say how many seconds of work each one takes.";
    how = { how: "time", seconds, per_hour: money };
  } else {
    const units = counts(typed.units);
    if (units === undefined) return "Say how many the quote is for.";
    how = { how: "batch", units, total: money };
  }
  return { id: newId(), kind: typed.kind, how, ...(note && { note }), ...(link && { link }), seen: today };
}

function howText(how: SellingHow) {
  switch (how.how) {
    case "nothing":
      return "none";
    case "each":
      return `${moneyText(how.amount)} for each one`;
    case "time":
      return `${how.seconds} seconds of work each, at ${moneyText(how.per_hour)} an hour`;
    case "batch":
      return `${moneyText(how.total)} quoted for ${how.units}`;
    case "once":
      return `${moneyText(how.total)} paid one time`;
  }
}

function Field({
  label,
  value,
  onChange,
  width = "w-32",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  width?: string;
}) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1 ${width}`}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className="h-8 rounded-lg border border-input bg-background px-2"
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {(Object.entries(options) as [T, string][]).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The batch sizes and the spoilt pieces. */
function Sizes({ list, save, locked }: { list: BuyingList; save: Save; locked: boolean }) {
  const selling = list.selling;
  const saved = `${selling?.batches.join(", ") ?? ""} ${selling?.scrap_percent ?? ""}`;
  const [batches, setBatches] = useKept(`sell:batches:${saved}`, selling?.batches.join(", ") ?? "100, 1000");
  const [scrap, setScrap] = useKept(`sell:scrap:${saved}`, String(selling?.scrap_percent ?? ""));
  const [wrong, setWrong] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const made = sizes(batches);
    if (typeof made === "string") return setWrong(made);
    const spoilt = scrap.trim() ? Number(scrap.trim()) : undefined;
    if (spoilt !== undefined && !(Number.isInteger(spoilt) && spoilt >= 0 && spoilt <= 99))
      return setWrong("Spoilt pieces are a whole number from 0 to 99, or left empty.");
    setWrong("");
    void save({
      ...list,
      selling: {
        batches: made,
        costs: selling?.costs ?? [],
        ...(spoilt !== undefined && { scrap_percent: spoilt }),
      },
    });
  };
  return (
    <form aria-label="Batch sizes" onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Field label="Batch sizes" value={batches} onChange={setBatches} width="w-56" />
      <Field label="Spoilt in 100, if known" value={scrap} onChange={setScrap} width="w-44" />
      <Button type="submit" variant="outline" disabled={locked}>
        {selling ? "Change the batches" : "Work out the batches"}
      </Button>
      {wrong && (
        <p role="alert" className="w-full">
          {wrong}
        </p>
      )}
    </form>
  );
}

function AddCost({ list, save, locked }: { list: BuyingList; save: Save; locked: boolean }) {
  const empty: TypedCost = {
    kind: "assembly",
    how: "each",
    amount: "",
    currency: list.currency,
    seconds: "",
    units: "",
    note: "",
    link: "",
  };
  const [typed, setTyped] = useKept("sell:cost", empty);
  const [wrong, setWrong] = useState("");
  const set =
    <K extends keyof TypedCost>(field: K) =>
    (value: TypedCost[K]) =>
      setTyped((t) => ({ ...t, [field]: value }));
  const selling = list.selling;
  if (!selling) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const made = cost(typed, new Date().toLocaleDateString("sv-SE"));
    if (typeof made === "string") return setWrong(made);
    setWrong("");
    void save({ ...list, selling: { ...selling, costs: [...selling.costs, made] } }).then(
      (done) => done && setTyped(empty),
    );
  };
  return (
    <form aria-label="Add a cost" onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Select label="Kind of cost" value={typed.kind} options={KINDS} onChange={set("kind")} />
      <Select label="How it is charged" value={typed.how} options={HOWS} onChange={set("how")} />
      {typed.how !== "nothing" && (
        <>
          <Field
            label={typed.how === "time" ? "Rate for an hour" : "Amount"}
            value={typed.amount}
            onChange={set("amount")}
          />
          <Field label="Its currency" value={typed.currency} onChange={set("currency")} width="w-28" />
        </>
      )}
      {typed.how === "time" && (
        <Field label="Seconds for each one" value={typed.seconds} onChange={set("seconds")} width="w-40" />
      )}
      {typed.how === "batch" && (
        <Field label="Quoted for how many" value={typed.units} onChange={set("units")} width="w-40" />
      )}
      <Field label="Who said so" value={typed.note} onChange={set("note")} width="w-48" />
      <Field label="Link, if there is one" value={typed.link} onChange={set("link")} width="w-64" />
      <Button type="submit" variant="outline" disabled={locked}>
        Add the cost
      </Button>
      {wrong && (
        <p role="alert" className="w-full">
          {wrong}
        </p>
      )}
    </form>
  );
}

function Result({ batch, scrapKnown }: { batch: SellingBatch; scrapKnown: boolean }) {
  const least = batch.at_least ? "At least " : "";
  return (
    <li aria-label={`${batch.units} to sell`} className="rounded-lg border p-3">
      <p className="font-medium">A batch of {batch.units}</p>
      {batch.totals.length === 0 && <p>Nothing is priced yet.</p>}
      {batch.totals.map((t) => {
        const money = (amount: number) => moneyText({ millionths: amount, currency: t.batch.currency });
        return (
          <div key={t.batch.currency} className="tabular-nums">
            <p className="text-lg font-medium">
              {least}
              {money(t.batch.millionths)}
            </p>
            <p>
              {least}
              {money(t.each)} for each one.
            </p>
            {t.once > 0 && (
              <p>
                Also {money(t.once)} paid one time, which is {money(t.once_each)} for each of this batch.
              </p>
            )}
            {t.unused > 0 && <p>{money(t.unused)} of it is for pieces that this batch does not use.</p>}
            {t.delivery_unknown.length > 0 && <p>Delivery is not known for {t.delivery_unknown.join(", ")}.</p>}
            {t.tax_on_top && <p>Tax comes on top of some of these prices.</p>}
            {t.tax_unknown && <p>For some prices nobody knows whether tax is in them.</p>}
          </div>
        );
      })}
      {batch.totals.length > 1 && (
        <p>{batch.totals.length === 2 ? "Both" : "All of these"} are to be paid: they are in different currencies.</p>
      )}
      {batch.old > 0 && (
        <p>
          {batch.old} {batch.old === 1 ? "price in it was" : "prices in it were"} seen more than 30 days ago and may
          have changed.
        </p>
      )}
      {batch.unpriced > 0 && (
        <p>
          {batch.unpriced} {batch.unpriced === 1 ? "thing has" : "things have"} no price for this batch.
        </p>
      )}
      {!scrapKnown && <p>Nobody has said how many pieces are spoilt, so none are added.</p>}
      {batch.missing.length > 0 && (
        <p>Not in it, because nobody has said: {batch.missing.map((k) => KINDS[k].toLowerCase()).join(", ")}.</p>
      )}
    </li>
  );
}

export function Selling({
  list,
  batches,
  save,
  locked,
}: {
  list: BuyingList;
  batches: SellingBatch[];
  save: Save;
  locked: boolean;
}) {
  const [open, setOpen] = useKept("sell:open", false);
  const selling = list.selling;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">Make it to sell</summary>
      <section aria-label="Make it to sell" className="mt-2 flex flex-col gap-3">
        <p className="text-muted-foreground">
          Parts come from the prices above. Everything else is what you say here, from a quote or from what you know.
          openform estimates nothing and adds no profit. To get a number that is missing, ask a maker or a seller for a
          quote. openform sends nothing to anyone.
        </p>
        <Sizes
          // Made anew when another program changes what it starts from.
          key={`${selling?.batches.join(" ") ?? ""}/${selling?.scrap_percent ?? ""}`}
          list={list}
          save={save}
          locked={locked}
        />
        {selling && (
          <>
            <ul aria-label="Costs" className="flex flex-col gap-1">
              {selling.costs.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    <strong>{KINDS[c.kind]}</strong>: {howText(c.how)}
                    {c.note && ` (${c.note})`}
                    {c.seen && `, ${c.seen}`}
                    {c.link && <span className="font-mono text-xs break-all select-text"> {c.link}</span>}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={locked}
                    onClick={() =>
                      void save({ ...list, selling: { ...selling, costs: selling.costs.filter((o) => o.id !== c.id) } })
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <AddCost list={list} save={save} locked={locked} />
            <ul className="flex flex-col gap-2">
              {batches.map((batch) => (
                <Result key={batch.units} batch={batch} scrapKnown={selling.scrap_percent !== undefined} />
              ))}
            </ul>
          </>
        )}
      </section>
    </details>
  );
}
