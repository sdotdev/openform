import type { Material, MaterialFamily, Property } from "@openform/contracts";
import { credits, figureOf, find, materials } from "@openform/materials";
import { Button, Input, Label } from "@openform/ui";
import { useKept } from "../kept";
import { Picture } from "./Picture";
import { TILES, Tile } from "./Tile";
import { Where } from "./Where";
import { figureText, PROPERTY } from "./words";

const SHOWN = 12;
const COMPARED: Property[] = ["density", "stiffness", "yield_strength", "tensile_strength"];

const KINDS = {
  All: undefined,
  Metal: ["metal"],
  Plastic: ["plastic", "rubber"],
  Printing: ["filament", "resin"],
  Wood: ["wood"],
  Other: ["masonry", "glass", "other"],
} as const satisfies Record<string, readonly MaterialFamily[] | undefined>;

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
  const [kind, setKind] = useKept<keyof typeof KINDS>("library.kind", "All");
  const [picked, setPicked] = useKept("library.picked", "");
  const [more, setMore] = useKept("library.more", 1);
  const families: readonly MaterialFamily[] | undefined = KINDS[kind];
  const found = (search.trim() ? find(search) : materials).filter((m) => !families || families.includes(m.family));
  const shown = found.slice(0, SHOWN * more);
  const toggle = (material: Material) =>
    setCompared((now) => (now.includes(material) ? now.filter((m) => m !== material) : [...now, material].slice(-3)));

  return (
    <section aria-labelledby="library" className="grid gap-3">
      <h2 id="library" className="font-medium">
        Library
      </h2>
      <div className="grid gap-1.5">
        <Label htmlFor="search" className="sr-only">
          Search {materials.length} materials
        </Label>
        <Input
          id="search"
          value={search}
          placeholder={`Search ${materials.length} materials`}
          autoComplete="off"
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <fieldset className="flex flex-wrap gap-1">
        <legend className="sr-only">Kind of material</legend>
        {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((name) => (
          <Button
            key={name}
            size="sm"
            variant={kind === name ? "secondary" : "ghost"}
            aria-pressed={kind === name}
            onClick={() => setKind(name)}
          >
            {name}
          </Button>
        ))}
      </fieldset>
      <p role="status" className="sr-only">
        {found.length === 0 ? "None found." : `${found.length} found.`}
      </p>
      {found.length === 0 && <p className="text-muted-foreground">None found. Weigh a part, or import a datasheet.</p>}
      <ul aria-label="Materials found" className={TILES}>
        {shown.map((material) => {
          const added = have.some((m) => m.id === material.id);
          return (
            <Tile
              key={material.id}
              material={material}
              open={picked === material.id}
              pick={() => setPicked(picked === material.id ? "" : material.id)}
            >
              <div className="flex flex-wrap gap-2">
                {!readOnly && (
                  <Button size="sm" disabled={added} onClick={() => add(material)}>
                    {added ? "Added" : "Add"}
                    <span className="sr-only"> {material.name}</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  aria-pressed={compared.includes(material)}
                  onClick={() => toggle(material)}
                >
                  {compared.includes(material) ? "Comparing" : "Compare"}
                  <span className="sr-only"> {material.name}</span>
                </Button>
              </div>
              <Where material={material} />
            </Tile>
          );
        })}
      </ul>
      {found.length > shown.length && (
        <Button variant="ghost" size="sm" className="justify-self-center" onClick={() => setMore(more + 1)}>
          Show more
        </Button>
      )}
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
