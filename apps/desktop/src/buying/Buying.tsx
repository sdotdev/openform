// What to buy for this product and what it comes to. It has no frame of its own,
// so that it can sit in any panel.

import { Button, Input, Label } from "@openform/ui";
import { useCallback, useEffect, useState } from "react";
import { useProject } from "../context";
import { send } from "../transport";
import { type BuyingList, isOld, type Kind, type Line, moneyText, readList, request, tally } from "./list";

type State = { at: "reading" } | { at: "none" } | { at: "read"; list: BuyingList } | { at: "wrong"; why: string };

function useBuyingList(projectId: string) {
  const [state, setState] = useState<State>({ at: "reading" });
  const again = useCallback(async () => {
    const result = await send({ command: "read_buying_list", args: { project_id: projectId } });
    if (result.result === "failed") return setState({ at: "wrong", why: result.error.message });
    const { answer } = result;
    if (answer.answer !== "file" || answer.value.as !== "text") return setState({ at: "none" });
    const found = readList(answer.value.content);
    setState("unreadable" in found ? { at: "wrong", why: found.unreadable } : { at: "read", list: found });
  }, [projectId]);
  // An AI writes the file while openform is in the background.
  useEffect(() => {
    void again();
    const look = () => void again();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [again]);
  return { state, again };
}

/** The computer's own day, as 2026-12-27. */
const today = () => new Date().toLocaleDateString("sv-SE");

function Copy({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState("");
  return (
    <>
      <Button
        variant="outline"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setSaid("Copied."),
            () => setSaid("It could not be copied. Select the text and copy it yourself."),
          )
        }
      >
        {label}
      </Button>
      <span role="status" className="text-xs text-muted-foreground">
        {said}
      </span>
    </>
  );
}

function Ask({ start }: { start?: BuyingList }) {
  const { opened } = useProject();
  const [kind, setKind] = useState<Kind>(start?.kind ?? "personal");
  const [units, setUnits] = useState(String(start?.units ?? 1));
  const [country, setCountry] = useState("");
  const count = Math.max(1, Math.floor(Number(units)) || 1);
  const text = request(opened.project.parts, { kind, units: count, country, today: today() });
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground">
        openform cannot search by itself yet. Copy this request into your AI program, run in this project's folder. It
        writes what it finds to buying.json, and this list then shows it.
      </p>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 font-medium">What is it for?</legend>
        {(
          [
            ["personal", "My own project"],
            ["business", "A product to sell"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="buying-kind" checked={kind === value} onChange={() => setKind(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex w-32 flex-col gap-1">
          <Label htmlFor="buying-units">How many to make</Label>
          <Input id="buying-units" type="number" min={1} value={units} onChange={(e) => setUnits(e.target.value)} />
        </div>
        <div className="flex w-48 flex-col gap-1">
          <Label htmlFor="buying-country">Country to deliver to</Label>
          <Input id="buying-country" value={country} onChange={(e) => setCountry(e.target.value)} />
        </div>
      </div>
      <details>
        <summary className="cursor-pointer">Read the request</summary>
        <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap select-text">
          {text}
        </pre>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Copy text={text} label="Copy the request" />
      </div>
    </div>
  );
}

function OneLine({ line }: { line: Line }) {
  const best = line.orders[0];
  return (
    <li className="py-2">
      <p className="flex flex-wrap justify-between gap-x-3">
        <span className="font-medium">
          {line.name} <span className="text-muted-foreground">× {line.needed}</span>
        </span>
        <span className="tabular-nums">{best ? moneyText(best.cost, best.offer.currency) : "No price found"}</span>
      </p>
      <ul className="mt-1 flex flex-col gap-2">
        {line.orders.map(({ offer, packs, pieces, cost }) => (
          <li key={`${offer.seller} ${offer.url} ${offer.currency}`} className="text-muted-foreground">
            <p>
              {offer.seller}: {packs} {packs === 1 ? "pack" : "packs"} of {offer.pack} ({pieces} in all),{" "}
              {moneyText(cost, offer.currency)}
              {offer.delivery === undefined ? "" : `, delivery ${moneyText(offer.delivery, offer.currency)}`}. Seen{" "}
              {offer.seen}
              {isOld(offer.seen, new Date()) && <strong className="text-status-warn">, may have changed</strong>}.
            </p>
            {offer.note && <p>{offer.note}</p>}
            <p className="font-mono text-xs break-all select-text">{offer.url}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Copy text={offer.url} label={`Copy link to ${offer.seller}`} />
            </div>
          </li>
        ))}
      </ul>
    </li>
  );
}

function Found({ list }: { list: BuyingList }) {
  const { opened } = useProject();
  const { lines, totals, unpriced } = tally(list, opened.project.parts);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground">
        {list.kind === "personal" ? "For your own project" : "For a product to sell"}, {list.units}{" "}
        {list.units === 1 ? "product" : "products"}. These come from buying.json. openform has not opened the links or
        checked the prices, so look at each page before you buy.
      </p>
      {totals.map((total) => (
        <div key={total.currency}>
          <p className="text-base font-medium tabular-nums">
            {unpriced.length > 0 ? "At least " : ""}
            {moneyText(total.low, total.currency)}
            {total.high > total.low && `, up to ${moneyText(total.high, total.currency)} with the dearest listed`}
          </p>
          {list.units > 1 && (
            <p className="text-muted-foreground">
              {moneyText(total.low / list.units, total.currency)} for each product
            </p>
          )}
          {total.deliveryUnknown.length > 0 && (
            <p className="text-muted-foreground">Delivery is not known for {total.deliveryUnknown.join(", ")}.</p>
          )}
        </div>
      ))}
      <p className="text-muted-foreground">Taxes and import duty are only in it if a price above includes them.</p>
      {list.kind === "business" && list.extras.length === 0 && (
        <p>Assembly, tooling and testing have no figures here, so they are not in the total.</p>
      )}
      {unpriced.length > 0 && <p>Not in the total, with no price: {unpriced.join(", ")}.</p>}
      {list.extras.length > 0 && (
        <ul className="text-muted-foreground">
          {list.extras.map((extra) => (
            <li key={`${extra.name} ${extra.currency} ${extra.source}`} className="break-words">
              {extra.name}: {moneyText(extra.low, extra.currency)} to {moneyText(extra.high, extra.currency)} for each{" "}
              {extra.per}. Seen {extra.seen}, from {extra.source}
            </li>
          ))}
        </ul>
      )}
      <ul className="divide-y">
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the file may name a thing twice.
          <OneLine key={index} line={line} />
        ))}
      </ul>
      {list.problems.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            {list.problems.length} {list.problems.length === 1 ? "line was" : "lines were"} left out
          </summary>
          <ul className="text-muted-foreground">
            {list.problems.map((problem, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two can read the same.
              <li key={index}>{problem}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Buying() {
  const { opened } = useProject();
  const { state, again } = useBuyingList(opened.project.manifest.id);
  return (
    <section aria-labelledby="buying" className="mt-4 flex flex-col gap-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="buying" className="font-medium">
          Buy the parts
        </h2>
        <Button variant="outline" onClick={() => void again()}>
          Read the list again
        </Button>
      </div>
      {state.at === "wrong" && <p role="alert">buying.json could not be used. {state.why}</p>}
      {state.at === "read" && <Found list={state.list} />}
      {state.at === "none" && <p>No buying list yet, so there is no total.</p>}
      {state.at === "read" ? (
        <details>
          <summary className="cursor-pointer">Ask an AI to search again</summary>
          <div className="mt-2">
            <Ask start={state.list} />
          </div>
        </details>
      ) : (
        state.at !== "reading" && <Ask />
      )}
    </section>
  );
}
