// The lines that differ between the file and the user's text of it.

export type Line = { mark: " " | "-" | "+" | "…"; text: string };

/** Beyond this the lines are not matched up: the two middles are shown whole. */
const MOST = 4_000_000;

export function diff(from: string, to: string, around = 3): Line[] {
  const a = from.split("\n");
  const b = to.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const same = (text: string): Line => ({ mark: " ", text });
  const gone = (text: string): Line => ({ mark: "-", text });
  const come = (text: string): Line => ({ mark: "+", text });

  let middle: Line[];
  if (x.length * y.length > MOST) {
    middle = [...x.map(gone), ...y.map(come)];
  } else {
    // How long the longest run of shared lines is, from each pair of places on.
    const wide = y.length + 1;
    const run = new Uint32Array((x.length + 1) * wide);
    const at = (i: number, j: number) => run[i * wide + j] as number;
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        run[i * wide + j] = x[i] === y[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
      }
    }
    middle = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push(same(x[i] as string));
        i++;
        j++;
      } else if (i < x.length && (j === y.length || at(i + 1, j) >= at(i, j + 1))) {
        middle.push(gone(x[i++] as string));
      } else {
        middle.push(come(y[j++] as string));
      }
    }
  }

  const all = [...a.slice(0, start).map(same), ...middle, ...a.slice(a.length - end).map(same)];
  if (around === Infinity) return all;
  // Only the changes, with a few lines around each.
  const near = new Set<number>();
  all.forEach((line, i) => {
    if (line.mark === " ") return;
    for (let k = Math.max(0, i - around); k <= Math.min(all.length - 1, i + around); k++) near.add(k);
  });
  const shown: Line[] = [];
  all.forEach((line, i) => {
    if (near.has(i)) shown.push(line);
    else if (near.has(i - 1)) shown.push({ mark: "…", text: "" });
  });
  return shown;
}
