// CAD mode: a new part from a plain shape, to build up by hand. It is a part made by code like any other.
import { Button } from "@openform/ui";
import { BoxIcon, CircleIcon, CylinderIcon } from "lucide-react";
import { useCad } from "./context";

const SHAPES = [
  ["Box", BoxIcon, "cad.makeBaseBox(size, size, size)"],
  ["Cylinder", CylinderIcon, "cad.makeCylinder(size / 2, size)"],
  ["Ball", CircleIcon, "cad.makeSphere(size / 2).translate([0, 0, size / 2])"],
] as const;

export function NewShape() {
  const cad = useCad();
  if (!cad) return null;
  return SHAPES.map(([name, Icon, shape]) => (
    <Button
      key={name}
      size="icon-sm"
      variant="ghost"
      className="rounded-full"
      aria-label={`New ${name.toLowerCase()}`}
      title={`New ${name.toLowerCase()}`}
      onClick={() =>
        cad.begin(
          "part code",
          `// All sizes are in mm.
const sizes = { size: { label: "Size", value: 20, min: 1, max: 500 } };

function main(cad, { size }) {
  return ${shape};
}
`,
          name,
          true,
        )
      }
    >
      <Icon aria-hidden />
    </Button>
  ));
}
