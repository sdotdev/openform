// Names for files and folders, from what the user typed or what a file was called.

/** Without what a system refuses, what cannot be seen, and what would hide it or end it badly. */
const plain = (text: string) => {
  const kept = text
    .normalize("NFC")
    .replace(/[\\/:<>"|?*\p{C}\p{Default_Ignorable_Code_Point}]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. _]+/, "");
  // By whole characters, because half an emoji cannot be saved.
  return [...kept]
    .slice(0, 60)
    .join("")
    .replace(/[. ]+$/, "");
};

/** Names that Windows keeps for devices, also with an ending such as "con.v2". */
const keptByWindows = (name: string) => /^(con|prn|aux|nul|(com|lpt)[\d¹²³]) *(\.|$)/i.test(name);

/** A name that every system takes, or `otherwise` when nothing is left of it. */
export function safeName(text: string, otherwise: string): string {
  const name = plain(text);
  return !name || keptByWindows(name) ? otherwise : name;
}

/** The folder for a new project, or nothing when nothing is left of its name. Spaces get in the way in a terminal. */
export function folderName(name: string): string {
  const folder = plain(name)
    .toLowerCase()
    .replace(/ +/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return keptByWindows(folder) ? `project-${folder}` : folder;
}

/** "@" and a whole label, at the start or after a space, and not the start of a longer word. */
const mention = (label: string) =>
  new RegExp(`(?<!\\S)@${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");

/** The project that the words name with "@", the longest name first. */
export const namedProject = <P extends { label: string }>(words: string, projects: P[]) =>
  [...projects].sort((a, b) => b.label.length - a.label.length).find((p) => mention(p.label).test(words));

/** The words for that project, without its name. */
export const without = (words: string, label: string) =>
  words
    .replace(mention(label), "")
    .replace(/[^\S\n]{2,}/g, " ")
    .trim();
