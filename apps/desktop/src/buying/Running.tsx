// What the product comes to so far, seen while parts are added. The sum is the
// core's, and the prices are changed under Buy.
import type { Buying } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext, useEffect } from "react";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { useKept } from "../kept";
import { send } from "../transport";
import { moneyText, waiting } from "./edit";

export function Running() {
  const { opened } = useProject();
  const views = useContext(ViewsContext);
  const id = opened.project.manifest.id;
  const [found, setFound] = useKept<Buying | undefined>("buying:found", undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed part changes the sum.
  useEffect(() => {
    const read = async () => {
      const result = await send({ command: "read_buying", args: { project_id: id } });
      if (result.result === "done" && result.answer.answer === "buying") setFound(result.answer.value);
    };
    void read();
    addEventListener("focus", read);
    return () => removeEventListener("focus", read);
  }, [id, opened.project.parts, setFound]);
  if (!found) return null;
  const { totals, unpriced } = found.tally;
  const offered = found.list ? waiting(found.list, found.tally.lines).size : 0;
  return (
    <section aria-label="Cost so far" className="flex items-center gap-3 rounded-2xl bg-muted/50 px-4 py-3">
      <p className="min-w-0 flex-1">
        {totals.length === 0 ? (
          <span className="text-muted-foreground">{offered > 0 ? "Prices found, not taken yet" : "No prices yet"}</span>
        ) : (
          <>
            <span className="font-medium tabular-nums">
              {totals.map((t) => `${t.at_least ? "At least " : ""}${moneyText(t.money)}`).join(" and ")}
            </span>{" "}
            <span className="text-muted-foreground">so far</span>
          </>
        )}
        {totals.length > 0 && unpriced > 0 && (
          <span className="text-muted-foreground"> · {unpriced} without a price</span>
        )}
      </p>
      <Button variant="secondary" size="sm" onClick={() => views?.show("buy")}>
        Prices
      </Button>
    </section>
  );
}
