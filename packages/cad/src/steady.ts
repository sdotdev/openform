const COLOURED = "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION(";

/**
 * The same shapes always give the same file. The engine writes the colours of bodies, at the end of the file, in the
 * order of where it happens to hold them. Here they are put in the order of what they colour, and numbered again.
 */
export function steady(file: string): string {
  // Where a record of this kind starts. A body may be called the same, but a name stands inside a record.
  const from = file.search(new RegExp(`^#\\d+ = ${COLOURED.replace("(", "\\(")}`, "m"));
  const to = file.indexOf("ENDSEC;", from);
  if (from < 0 || to < 0) return file;
  const entities = new Map(
    file
      .slice(from, to)
      .split(/^(?=#\d+ = )/m)
      .map((text) => {
        const [head = "", id] = /^#(\d+) = /.exec(text) ?? [];
        return [Number(id), text.slice(head.length)];
      }),
  );
  const refs = (id: number) => [...(entities.get(id) ?? "").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  /** The number of what a styled item colours, which is the last that it names. It stands before the colours. */
  const coloured = (item: number) => refs(item).at(-1) ?? 0;
  const roots = [...entities.keys()].filter((id) => entities.get(id)?.startsWith(COLOURED));
  // One body alone has no order to get wrong.
  if (roots.length < 2 && refs(roots[0] ?? 0).filter((id) => entities.has(id)).length < 2) return file;
  const items = (root: number) =>
    refs(root)
      .filter((id) => entities.has(id))
      .sort((a, b) => coloured(a) - coloured(b));
  roots.sort((a, b) => coloured(items(a)[0] ?? 0) - coloured(items(b)[0] ?? 0));

  // Numbered as they are met, as the engine does it.
  const numbers = new Map<number, number>();
  const order: number[] = [];
  const first = Math.min(...entities.keys());
  const meet = (id: number) => {
    if (!entities.has(id) || numbers.has(id)) return;
    numbers.set(id, first + order.length);
    order.push(id);
    for (const next of roots.includes(id) ? items(id) : refs(id)) meet(next);
  };
  for (const root of roots) meet(root);
  const renamed = (text: string) => text.replace(/#(\d+)/g, (_, id) => `#${numbers.get(Number(id)) ?? id}`);
  const written = order.map((id) => {
    let text = entities.get(id) ?? "";
    if (roots.includes(id)) {
      const listed = items(id).map((item) => `#${item}`);
      // The list of the items, in their new order. A line break in this file means nothing.
      text = text.replace(/\r?\n\s*/g, "").replace(/\((#\d+(,#\d+)*)\)/, `(${listed.join(",")})`) + "\n";
    }
    return `#${numbers.get(id)} = ${renamed(text)}`;
  });
  return file.slice(0, from) + written.join("") + file.slice(to);
}
