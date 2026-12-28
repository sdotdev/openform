// The picture of a known part beside its name, and a plain box for one of the user's own.
import type { Part } from "@openform/contracts";
import { Box } from "lucide-react";
import { lookOf } from "../wiring/looks";
import { pictureOf } from "../wiring/pictures";

export function PartPicture({ part }: { part: Part | undefined }) {
  const look = part && lookOf(part);
  return look ? (
    <img src={pictureOf(look.drawn, part)} alt="" className="h-8 w-10 shrink-0 object-contain" />
  ) : (
    <Box aria-hidden="true" className="h-8 w-10 shrink-0 p-1 text-muted-foreground" />
  );
}
