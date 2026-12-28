// What an empty panel offers: the one thing that can be done about it today.
import { Button } from "@openform/ui";
import { useContext } from "react";
import { ViewsContext } from "./features/shell/views";
import { KeptContext } from "./kept";

/** Goes to where the product is described, which is where all work starts from. */
export function ToBrief() {
  const views = useContext(ViewsContext);
  if (!views) return null;
  return (
    <Button variant="outline" size="sm" className="mt-2" onClick={() => views.show("brief")}>
      Go to the Brief
    </Button>
  );
}

/** Goes to the known parts, with their list open. */
export function ToKnownPart() {
  const views = useContext(ViewsContext);
  const kept = useContext(KeptContext);
  if (!views) return null;
  return (
    <Button
      size="sm"
      className="mt-2"
      onClick={() => {
        kept.set("parts.choosing", true);
        views.show("parts", "add-known-part");
      }}
    >
      Add a known part
    </Button>
  );
}
