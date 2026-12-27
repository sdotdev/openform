// What an agent sends may come from a hostile page. Characters that hide or
// reorder text are shown as codes, so that a command cannot look like another.

const hidden =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what this is for.
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: each is meant by itself.
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF0-\uFFFB\u{E0000}-\u{E007F}]/gu;

export const visible = (text: string) =>
  text.replace(hidden, (c) => `[U+${(c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0")}]`);
