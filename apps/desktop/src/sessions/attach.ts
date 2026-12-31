import type { Session } from "../session";

/** How a request names an attached file. The core reads these lines, in `crates/adapters`. */
export const NAMED = "Attached file: ";
/** A request's words and the names of the files it was sent with. */
export function attached(words: string) {
  const files: string[] = [];
  const rest = words.replace(/^Attached file: attachments\/(.+)$\n?/gm, (_, name: string) => {
    files.push(name.trim());
    return "";
  });
  return { words: rest.replace(/\n{3,}/g, "\n\n").trim(), files };
}
/** The most one file may be. It goes to the core in one message. */
export const MOST_ATTACHED = 100 * 1024 * 1024;

const base64 = (file: File) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(file);
  });

/** Copies the files into the project. Gives the lines that name them, or why one was not copied. */
export async function attach(session: Session, project_id: string, files: File[]) {
  const lines: string[] = [];
  for (const file of files) {
    // A file can be moved or changed after it was picked.
    const data = await base64(file).catch(() => undefined);
    if (data === undefined)
      return {
        error: {
          code: "invalid" as const,
          message: `${file.name} could not be read, so nothing was sent.`,
          next_step: "Take it off the message, or add it again.",
        },
      };
    const reply = await session.ask({ command: "attach", args: { project_id, name: file.name, data } });
    if (reply.result === "failed") return { error: reply.error };
    if (reply.answer.answer === "attached") lines.push(`${NAMED}${reply.answer.value}`);
  }
  return { lines: lines.join("\n") };
}
