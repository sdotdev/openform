import type { Material } from "@openform/contracts";
import { lookOf } from "./looks";

const FILES = import.meta.glob<string>("./pictures/*.{webp,svg}", { eager: true, query: "?url", import: "default" });

/** Beside the name of a material. It says nothing that the name does not, so it has no words of its own. */
export function Picture({ of, large = false }: { of: Material | undefined; large?: boolean }) {
  const size = large ? "size-14 shrink-0" : "size-8 shrink-0";
  const look = of && lookOf(of);
  const file = look && (FILES[`./pictures/${look}.webp`] ?? FILES[`./pictures/${look}.svg`]);
  return file ? (
    <img src={file} alt="" className={size} />
  ) : (
    <span aria-hidden="true" className={`${size} rounded-full bg-muted`} />
  );
}
