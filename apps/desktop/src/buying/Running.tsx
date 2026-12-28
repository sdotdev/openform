// What the product comes to so far, seen while parts are added. The sum is the
// core's, and the prices are changed under Buy.
import type { Buying } from "@openform/contracts";
import { Button, Sprite } from "@openform/ui";
import { useContext, useEffect, useState } from "react";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { send } from "../transport";
import { moneyText } from "./edit";

export function Running() {
  const { opened } = useProject();
  const views = useContext(ViewsContext);
  const id = opened.project.manifest.id;
  const [found, setFound] = useState<Buying>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed part changes the sum.
  useEffect(() => {
    const read = async () => {
      const result = await send({ command: "read_buying", args: { project_id: id } });
      if (result.result === "done" && result.answer.answer === "buying") setFound(result.answer.value);
    };
    void read();
    addEventListener("focus", read);
    return () => removeEventListener("focus", read);
  }, [id, opened.project.parts]);
  if (!found) return null;
  const { totals, unpriced } = found.tally;
  return (
    <section aria-label="Cost so far" className="pixel-card flex items-center gap-3 rounded-2xl bg-muted/50 px-4 py-3">
      <Sprite name="coin" className="size-6 shrink-0 text-primary-ink" />
      <p className="min-w-0 flex-1">
        {totals.length === 0 ? (
          <span className="text-muted-foreground">No prices yet</span>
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
