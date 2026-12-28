// What a tool said, made fit to read: a name for the step, and the data in an
// answer that is JSON, so that it is not shown as braces and escaped line breaks.

/** openform's own tools, by what they do. */
const OWN: Record<string, string> = {
  skill: "Read openform's guide",
  overview: "Read the project",
  known_parts: "Looked up known parts",
  check: "Checked the project's files",
  weight: "Worked out the weight",
  costs: "Added up the costs",
  show: "Showed it on screen",
  review: "Reviewed the design",
  wiring: "Checked the wiring",
  fit: "Checked that the pieces fit",
  shape: "Looked at a part's shape",
  run: "Tried it in the simulation",
};
// As the AI programs name them: "openform_app: skill", "mcp__openform_app__skill".
const NAMED = /^(?:mcp__)?openform_app(?:__|_|: ?|\.)(\w+)$/;

const SHELL =
  /^(?:"[^"]*(?:powershell|pwsh|bash|zsh|cmd|sh)(?:\.exe)?"|\S*(?:powershell|pwsh|bash|zsh|cmd|sh)(?:\.exe)?)(?:\s+-NoProfile)?\s+(?:-lc|-c|-Command|\/c)\s+(['"]?)([\s\S]+?)\1$/i;

/** Which of openform's own tools a step used, if it was one. */
export const openformTool = (label: string): string | undefined => NAMED.exec(label.trim())?.[1];

/** A step's name in one line, and whether it is one of openform's own tools. */
export function stepName(label: string): { name: string; own: boolean } {
  const tool = NAMED.exec(label.trim())?.[1];
  const known = tool === undefined ? undefined : OWN[tool];
  if (known) return { name: known, own: true };
  // A command comes wrapped in the shell that runs it, which says nothing.
  const inner = SHELL.exec(label.trim())?.[2];
  return { name: (inner ?? label).split("\n", 1)[0] ?? "", own: false };
}

/** The mark of an answer that was cut to fit. */
const CUT = /(…| \[Cut off here[^\]]*\])$/;

const parsed = (text: string): object | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
};

/** Closes what a cut left open, dropping the last values until it can be read. */
function mended(text: string): object | undefined {
  const open: string[] = [];
  // Each comma outside a string, with what is open there: a place to cut back to.
  const commas: [number, string][] = [];
  let string = false;
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    if (string) {
      if (c === "\\") at++;
      else if (c === '"') string = false;
    } else if (c === '"') string = true;
    else if (c === "{") open.push("}");
    else if (c === "[") open.push("]");
    else if (c === "}" || c === "]") open.pop();
    else if (c === ",") commas.push([at, [...open].reverse().join("")]);
  }
  const whole = parsed(`${text}${string ? '"' : ""}${[...open].reverse().join("")}`);
  if (whole) return whole;
  for (const [at, close] of commas.reverse().slice(0, 20)) {
    const value = parsed(text.slice(0, at) + close);
    if (value) return value;
  }
  return undefined;
}

/**
 * The words before a JSON answer and the data in it, or nothing for plain words.
 * `own` is for openform's own tools: some programs cut those answers short and
 * leave no mark.
 */
export function readable(text: string, own = false): { before: string; data: object; cut: boolean } | undefined {
  const trimmed = text.trim();
  const start = /(?:^|\s)(?=\{\s*["}]|\[\s*[{["\]])/.exec(trimmed);
  if (!start) return undefined;
  const at = start.index + start[0].length;
  const json = trimmed.slice(at);
  const before = trimmed.slice(0, at).trim();
  const data = parsed(json);
  if (data) return { before, data, cut: false };
  if (!own && !CUT.test(json)) return undefined;
  const rest = mended(json.replace(CUT, ""));
  return rest && { before, data: rest, cut: true };
}

// A Windows path, where a backslash before an n starts a folder or a file.
// A dot at the end of a sentence is not the start of `.\`.
const PATH = /((?:\b[A-Za-z]:|(?<![^\s"'`(])\.{1,2}|\\)\\[^\s"'`]*)/;

/** Line breaks that arrived written out, as `\n`, made into line breaks. Paths are left alone. */
export const unescaped = (text: string): string =>
  text
    .split(PATH)
    .map((piece, at) => (at % 2 ? piece : piece.replaceAll("\\n", "\n")))
    .join("");
