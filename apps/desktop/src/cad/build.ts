// Makes a part from its code. Part code runs beside the CAD engine, and a build123d script in a box of its own, whose
// bodies the CAD engine then takes over. Both give the same.
import { type CadClient, CadProblem, type Result } from "@openform/cad";
import { ScriptBox, ScriptProblem } from "@openform/script";

/** Part code is openform's own JavaScript. */
export const LANGUAGES = ["part code", "build123d"] as const;
export type Language = (typeof LANGUAGES)[number];

export interface Code {
  code: string;
  language: Language;
  /** The values that differ from those in the code. */
  sizes?: Record<string, number> | undefined;
}

/** Runs scripts. Tests have one of their own. */
export type Scripts = Pick<ScriptBox, "run" | "end">;

/**
 * One for the whole app, as each takes about 500 MB while it is there. A script can change the Python that the next
 * one gets, so what runs here says whose it is: the open project's session. Each project gets a Python of its own.
 */
export const newScripts = (): Scripts =>
  new ScriptBox(async () => (await import("@openform/script/app")).load("shapes"));

export const scripts: Scripts = newScripts();

export async function build(
  { cad, scripts, owner }: { cad: CadClient; scripts: Scripts; owner?: object },
  { code, language, sizes }: Code,
  date: string,
  seconds: number,
  stop: AbortSignal,
  slow: string,
): Promise<Result<"build">> {
  if (language === "part code") {
    return cad.run({ job: "build", code, date, ...(sizes && { sizes }) }, seconds, stop, slow);
  }
  const start = performance.now();
  const left = await scripts.run({ code, ...(sizes && { sizes }) }, seconds, stop, slow, owner).catch((error) => {
    throw error instanceof ScriptProblem ? new CadProblem(error.kind, error.message) : error;
  });
  const rest = Math.max(1, seconds - (performance.now() - start) / 1000);
  return cad.run({ job: "take", ...left, date, ...(sizes && { changed: sizes }) }, rest, stop, slow);
}
