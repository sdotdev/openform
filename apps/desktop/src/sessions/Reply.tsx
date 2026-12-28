// An agent's answer, drawn with its headings, lists, tables and code.
//
// The text may come from a hostile page. So it is read into parts, and each part
// becomes an element made here. There is no HTML from the text, no picture that
// is loaded and no link that can be pressed: an address is shown as it is.
// Whatever is not known here is shown as it was written, so nothing is hidden.

import type { Draw } from "@openform/ui";
import { Lexer, type Token, type Tokens } from "marked";
import { Fragment, memo, type ReactNode } from "react";
import { visible } from "./visible";

/** Longer answers are shown as they were written. */
const LONGEST = 100_000;
/** A longer piece without a break is shown as it was written, because some take far too long to read. */
const LONGEST_PIECE = 2_000;
/** A piece up to this long is read even when the time is up, because none of them can
 * take long. So an ordinary answer has its form on a slow computer as well. */
const SHORT_PIECE = 200;
/** For one answer, in milliseconds. After that the rest is shown as it was written. */
const TIME = 40;
/** Quotes and lists inside each other, before the rest is shown as it was written. */
const DEEPEST = 12;

/** The parts of a text, or nothing when it cannot be read in time. */
export function parts(text: string, now = () => performance.now()): Token[] | undefined {
  if (text.length > LONGEST) return undefined;
  try {
    const lexer = new Lexer({ gfm: true, breaks: true });
    const until = now() + TIME;
    const all = lexer.blockTokens(text, []);
    // It grows while it is read.
    for (const piece of lexer.inlineQueue) {
      const { length } = piece.src;
      if (length <= SHORT_PIECE || (length <= LONGEST_PIECE && now() < until))
        lexer.inlineTokens(piece.src, piece.tokens);
      else piece.tokens.push({ type: "text", raw: piece.src, text: piece.src });
    }
    return all;
  } catch {
    // Quotes inside quotes, thousands deep.
    return undefined;
  }
}

const mono = "rounded bg-muted px-1 font-mono text-[0.9em] break-all";

function draw(tokens: Token[] | undefined, depth: number): ReactNode {
  return tokens?.map((token, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
    <Fragment key={at}>{one(token, depth)}</Fragment>
  ));
}

function one(token: Token, depth: number): ReactNode {
  if (depth > DEEPEST) return token.raw;
  const inside = () => draw((token as Tokens.Generic).tokens, depth + 1);
  switch (token.type) {
    case "space":
      return null;
    case "heading": {
      const size = token.depth === 1 ? "text-lg" : token.depth === 2 ? "text-base" : "";
      return (
        // Below the headings of the app itself.
        // biome-ignore lint/a11y/useSemanticElements: the level is known only now.
        <div role="heading" aria-level={Math.min(6, token.depth + 2)} className={`mt-1 font-semibold ${size}`}>
          {inside()}
        </div>
      );
    }
    case "paragraph":
      return <p>{inside()}</p>;
    case "text":
      return token.tokens ? inside() : token.text;
    case "escape":
      return token.text;
    case "strong":
      return <strong className="font-semibold">{inside()}</strong>;
    case "em":
      return <em>{inside()}</em>;
    case "del":
      return <del>{inside()}</del>;
    case "br":
      return <br />;
    case "hr":
      return <hr className="my-1" />;
    case "codespan":
      return <code className={mono}>{token.text}</code>;
    case "code":
      return (
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="max-h-80 overflow-auto rounded-md bg-muted p-2 font-mono text-xs"
        >
          {token.lang ? <span className="block text-muted-foreground">{token.lang}</span> : null}
          {token.text}
        </pre>
      );
    case "blockquote":
      return <blockquote className="grid gap-2 border-l-2 pl-3 text-muted-foreground">{inside()}</blockquote>;
    case "list": {
      const items = (token as Tokens.List).items.map((item, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
        <li key={at} className="pl-1">
          {draw(item.tokens, depth + 1)}
        </li>
      ));
      return token.ordered ? (
        <ol start={token.start || 1} className="grid list-decimal gap-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul className="grid list-disc gap-1 pl-5">{items}</ul>
      );
    }
    case "checkbox":
      return token.checked ? "☑ " : "☐ ";
    case "table": {
      const { header, rows } = token as Tokens.Table;
      const cell = "border px-2 py-1 text-left align-top";
      return (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        <div tabIndex={0} className="overflow-x-auto">
          <table className="border-collapse text-sm wrap-break-word">
            <thead>
              <tr>
                {header.map((c, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns have no other name.
                  <th key={at} className={`${cell} font-semibold`}>
                    {draw(c.tokens, depth + 1)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
                <tr key={at}>
                  {row.map((c, column) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns have no other name.
                    <td key={column} className={cell}>
                      {draw(c.tokens, depth + 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "link":
      // The words may say another place than the address.
      return token.raw === token.href || token.text === token.href ? (
        <span className="break-all underline decoration-dotted">{token.href}</span>
      ) : (
        <>
          {inside()} <span className="break-all text-muted-foreground">({token.href})</span>
        </>
      );
    default:
      // HTML, pictures and whatever else there may be.
      return token.raw;
  }
}

/** Drawn again only when the text changed. */
export const Reply = memo(function Reply({ text }: { text: string }) {
  // A line may end as on Windows. Any other carriage return is shown.
  const shown = visible(text.replace(/\r\n/g, "\n"));
  const all = parts(shown);
  return all ? (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 wrap-anywhere">{draw(all, 0)}</div>
  ) : (
    <p className="wrap-anywhere whitespace-pre-wrap">{shown}</p>
  );
});

/** For the parts from `@openform/ui` that show what a tool or an agent wrote. */
export const DRAW: Draw = { words: (text) => <Reply text={text} />, plain: visible };
