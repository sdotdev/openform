// The steps of a brief or a design, read from the part of it that has arrived.

const BLOCKS: Record<string, readonly [name: string, field: string][]> = {
  design: [
    ["Requirements", "requirements"],
    ["Parts and shapes", "parts"],
    ["Wiring", "wires"],
    ["Joints", "joints"],
  ],
  brief: [
    ["Summary", "summary"],
    ["Concept sketches", "concepts"],
    ["Areas", "areas"],
    ["Requirements", "requirements"],
  ],
};

export function writing(block: string) {
  const fields = BLOCKS[/"kind"\s*:\s*"(\w+)"/.exec(block)?.[1] ?? ""];
  if (!fields) return undefined;
  const at = fields.map(([, field]) => block.search(new RegExp(`"${field}"\\s*:`)));
  const now = at.indexOf(Math.max(...at));
  return fields.map(([name, field], n) => {
    const state = (at[n] ?? -1) < 0 ? "later" : n === now ? "now" : "done";
    // The last few parts by name, so that it is seen to move.
    const names =
      field === "parts" && state === "now"
        ? [...block.slice(at[n] ?? 0).matchAll(/"(?:name|known)"\s*:\s*"([^"]{1,60})"/g)]
        : [];
    return {
      name,
      state,
      found: names
        .slice(-3)
        .map((m) => m[1])
        .join(", "),
    };
  });
}
