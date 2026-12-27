import type { Material, Property } from "@openform/contracts";
import { figureOf } from "@openform/materials";
import { figureText, PROPERTY, whereFrom } from "./words";

/** Every figure of one material, with where it is from, behind one line. */
export function Where({ material }: { material: Material }) {
  const properties = Object.keys(material.properties) as Property[];
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
        Figures and sources<span className="sr-only"> for {material.name}</span>
      </summary>
      <dl className="mt-1 grid gap-2 border-l-2 pl-3">
        {properties.map((property) => {
          const figure = figureOf(material, property);
          return (
            <div key={property}>
              <dt className="font-medium">
                {PROPERTY[property]}: {figureText(figure)}
              </dt>
              {whereFrom(figure).map(([name, text]) => (
                <dd key={name} className="text-muted-foreground">
                  {name}: {text}
                </dd>
              ))}
            </div>
          );
        })}
      </dl>
    </details>
  );
}
