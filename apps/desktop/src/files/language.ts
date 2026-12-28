/** The language a file is coloured as, from its name. */
const BY_ENDING: Record<string, string> = {
  c: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  h: "cpp",
  hpp: "cpp",
  ino: "cpp",
  css: "css",
  html: "html",
  svg: "xml",
  xml: "xml",
  ini: "ini",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  json: "json",
  md: "markdown",
  py: "python",
  sh: "shellscript",
  toml: "toml",
  yaml: "yaml",
  yml: "yaml",
};

/** Colouring runs on the page, so a long file or a very long line stays plain. */
const MOST = 100_000;
const LONGEST_LINE = 2_000;

export const languageOf = (path: string, text: string) => {
  const ending = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  const language = Object.hasOwn(BY_ENDING, ending) ? BY_ENDING[ending] : undefined;
  if (!language || text.length > MOST || text.split("\n").some((line) => line.length > LONGEST_LINE)) return undefined;
  return language;
};
