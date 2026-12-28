import type { Material } from "@openform/contracts";
import { lookOf } from "./looks";

const FILES = import.meta.glob<string>("./pictures/*.{webp,svg}", { eager: true, query: "?url", import: "default" });

/** Beside the name of a material. It says nothing that the name does not, so it has no words of its own. */
export function Picture({ of }: { of: Material | undefined }) {
  const look = of && lookOf(of);
  const file = look && (FILES[`./pictures/${look}.webp`] ?? FILES[`./pictures/${look}.svg`]);
  return file ? (
    <img src={file} alt="" width={32} height={32} className="size-8 shrink-0" />
  ) : (
    <span aria-hidden="true" className="size-8 shrink-0 rounded-full border" />
  );
}
