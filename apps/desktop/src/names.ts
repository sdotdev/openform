// Names for files and folders, from what the user typed or what a file was called.

/** Without what a system refuses, what cannot be seen, and what would hide it or end it badly. */
const plain = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\\/:<>"|?*\p{C}\p{Default_Ignorable_Code_Point}]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. _]+/, "")
    .slice(0, 60)
    .replace(/[. ]+$/, "");

/** Names that Windows keeps for devices, also with an ending such as "con.v2". */
const keptByWindows = (name: string) => /^(con|prn|aux|nul|com\d|lpt\d) *(\.|$)/i.test(name);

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
