import type { Material, Property } from "@openform/contracts";
import { credits, figureOf, find, materials } from "@openform/materials";
import { Button, Input, Label } from "@openform/ui";
import { useKept } from "../kept";
import { Picture } from "./Picture";
import { Where } from "./Where";
import { figureText, PROPERTY } from "./words";

const SHOWN = 8;
const COMPARED: Property[] = ["density", "stiffness", "yield_strength", "tensile_strength"];

export function Library({
  have,
  readOnly,
  add,
}: {
  have: readonly Material[];
  readOnly: boolean;
  add: (material: Material) => void;
}) {
  const [search, setSearch] = useKept("library.search", "");
  const [compared, setCompared] = useKept<Material[]>("library.compared", []);
  const found = search.trim() ? find(search) : materials;
  const toggle = (material: Material) =>
    setCompared((now) => (now.includes(material) ? now.filter((m) => m !== material) : [...now, material].slice(-3)));

  return (
    <section aria-labelledby="library" className="grid gap-2">
      <h2 id="library" className="font-medium">
        Library
      </h2>
      <div className="grid gap-1.5">
        <Label htmlFor="search">Search {materials.length} materials</Label>
        <Input
          id="search"
          value={search}
          placeholder="perspex, aluminium 6061, PLA"
          autoComplete="off"
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <p role="status" className="text-muted-foreground">
        {found.length === 0
          ? "None found. Weigh a part, or import a datasheet."
          : found.length > SHOWN
            ? `The first ${SHOWN} of ${found.length}. Type more to narrow them.`
            : `${found.length} found.`}
      </p>
      <ul aria-label="Materials found" className="divide-y">
        {found.slice(0, SHOWN).map((material) => {
          const added = have.some((m) => m.id === material.id);
          return (
            <li key={material.id} className="grid gap-1 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Picture of={material} />
                <span className="mr-auto">
                  <span className="font-medium">{material.name}</span>{" "}
                  <span className="text-muted-foreground">
                    {material.family}, {figureText(figureOf(material, "density"))}
                  </span>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={compared.includes(material)}
                  onClick={() => toggle(material)}
                >
                  Compare<span className="sr-only"> {material.name}</span>
                </Button>
                {!readOnly && (
                  <Button size="sm" disabled={added} onClick={() => add(material)}>
                    {added ? "Added" : "Add"}
                    <span className="sr-only"> {material.name}</span>
                  </Button>
                )}
              </div>
              <Where material={material} />
            </li>
          );
        })}
      </ul>
      {compared.length > 1 && (
        <table className="w-full table-fixed border-collapse text-left">
          <caption className="text-left font-medium">Compared</caption>
          <thead>
            <tr className="border-b">
              <th scope="col">Figure</th>
              {compared.map((m) => (
                <th key={m.id} scope="col" className="align-bottom">
                  <Picture of={m} />
                  {m.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARED.map((property) => (
              <tr key={property} className="border-b align-top">
                <th scope="row" className="font-normal text-muted-foreground">
                  {PROPERTY[property]}
                </th>
                {compared.map((m) => (
                  <td key={m.id}>{figureText(figureOf(m, property))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary className="cursor-pointer font-medium">Sources and credits</summary>
        <ul className="mt-1 grid gap-2">
          {credits().map((source) => (
            <li key={source.id}>
              <p>{source.credit}</p>
              <p className="text-muted-foreground">
                {source.title}, {source.year}. {source.licence}. {source.url}
              </p>
              {source.notice && <p className="text-muted-foreground">{source.notice}</p>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
