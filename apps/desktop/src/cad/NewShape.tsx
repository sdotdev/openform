// CAD mode: a new part from a plain shape, to build up by hand. It is a part made by code like any other.
import { Box as BoxIcon, Circle as CircleIcon, Cylinder as CylinderIcon } from "@openform/ui/icons";
import { useCad } from "./context";
import { ToolButton } from "./ToolButton";

const SHAPES = [
  ["Box", BoxIcon, "cad.makeBaseBox(size, size, size)"],
  ["Cylinder", CylinderIcon, "cad.makeCylinder(size / 2, size)"],
  ["Ball", CircleIcon, "cad.makeSphere(size / 2).translate([0, 0, size / 2])"],
] as const;

export function NewShape() {
  const cad = useCad();
  if (!cad) return null;
  return SHAPES.map(([name, icon, shape]) => (
    <ToolButton
      key={name}
      name={name}
      icon={icon}
      press={() =>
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
    />
  ));
}
