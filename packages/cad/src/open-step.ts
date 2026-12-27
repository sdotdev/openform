import type { Engine } from "./engine.ts";
import { Refused } from "./refused.ts";
import type { Opened } from "./wire.ts";

/** Reads the solid bodies of a STEP file. Loose lines and notes in the file are not measured, because they make a part look larger. */
export async function openStep({ oc, cad, keep }: Engine, bytes: Uint8Array): Promise<Opened> {
  const name = "/in.step";
  oc.FS.writeFile(name, bytes);
  const reader = keep.it(new oc.STEPControl_Reader());
  try {
    if (String(reader.ReadFile(name)) !== "IFSelect_RetDone") {
      throw new Refused("This is not a STEP file that can be read, or part of it is missing.");
    }
  } finally {
    oc.FS.unlink(name);
  }
  const progress = keep.it(new oc.Message_ProgressRange());
  reader.TransferRoots(progress);
  const all = keep.it(reader.OneShape());
  if (all.IsNull()) throw new Refused("This STEP file has no shapes in it.");
  const { solids } = cad.cast(all) as InstanceType<typeof cad.Compound>;
  if (!solids.length) throw new Refused("This STEP file has no solid body in it, only loose surfaces or lines.");
  return {
    bodies: solids.map((solid) => {
      const [min, max] = solid.boundingBox.bounds;
      return {
        size_mm: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
        volume_mm3: cad.measureVolume(solid),
      };
    }),
  };
}
