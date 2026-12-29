// One material as a card: its picture and name, and the rest when it is picked.
import type { Material } from "@openform/contracts";
import { figureOf } from "@openform/materials";
import { type ReactNode, useId } from "react";
import { Name } from "./Name";
import { Picture } from "./Picture";
import { figureText } from "./words";

export function Tile({
  material,
  open,
  pick,
  show,
  children,
}: {
  material: Material;
  open: boolean;
  pick: () => void;
  /** What the AI's cursor finds it by. */
  show?: string;
  /** What shows under the card while it is picked. */
  children: ReactNode;
}) {
  const id = useId();
  return (
    <li data-show={show} className={`rounded-2xl bg-muted/50 ${open ? "col-span-full" : ""}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={pick}
        className={`flex w-full rounded-2xl p-3 hover:bg-muted ${open ? "items-center gap-3 text-left" : "flex-col items-center gap-2 text-center"}`}
      >
        <Picture of={material} large />
        <span className="min-w-0 max-w-full">
          <span className="block break-words font-medium">
            <Name of={material.name} />
          </span>
          <span className="block text-xs text-muted-foreground">{figureText(figureOf(material, "density"))}</span>
        </span>
      </button>
      {open && (
        <div id={id} className="grid gap-2 px-3 pb-3">
          {children}
        </div>
      )}
    </li>
  );
}

export const TILES = "grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2";
