import { Bot } from "lucide-react";
import claude from "./logos/claude-color.svg?url";
import codex from "./logos/codex-color.svg?url";
import gemini from "./logos/gemini-color.svg?url";
import grok from "./logos/grok.svg?url";
import opencode from "./logos/opencode.svg?url";

const COLOUR: Record<string, string> = { claude, codex, gemini };
/** Black or white brands, drawn in the colour of the words. */
const PLAIN: Record<string, string> = { grok, opencode };

/** The logo of an AI program, or a plain picture for one that openform does not know. */
export function Logo({ of, className = "size-5" }: { of: string; className?: string }) {
  const style = `${className} shrink-0`;
  if (COLOUR[of]) return <img src={COLOUR[of]} alt="" data-logo={of} className={style} />;
  if (!PLAIN[of]) return <Bot aria-hidden className={`${style} text-muted-foreground`} />;
  const mask = `url("${PLAIN[of]}") center / contain no-repeat`;
  return <span aria-hidden data-logo={of} className={`${style} bg-foreground`} style={{ mask }} />;
}
