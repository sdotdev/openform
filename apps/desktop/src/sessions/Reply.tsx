// An agent's answer, drawn with its headings, lists, tables and code.
//
// The text may come from a hostile page. So it is read into parts, and each part
// becomes an element made here. There is no HTML from the text, no picture that
// is loaded and no link that can be pressed: an address is shown as it is.
// Whatever is not known here is shown as it was written, so nothing is hidden.

import type { Draw } from "@openform/ui";
import { Lexer, type Token, type Tokens } from "marked";
import { Fragment, memo, type ReactNode } from "react";
import { useReveal } from "./reveal";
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
/** Code up to this many lines is shown at once. */
const SHORT_CODE = 4;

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

const mono = "rounded bg-muted px-1 font-mono text-[0.9em] wrap-anywhere";

/** Each word by itself, so that one that is new can fade in and the rest stand still. */
const words = (text: string) =>
  text.split(/(\s+)/).map((word, at) =>
    at % 2 || !word ? (
      word
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
      <span key={at} className="word-in">
        {word}
      </span>
    ),
  );

function draw(tokens: Token[] | undefined, depth: number, live: boolean): ReactNode {
  return tokens?.map((token, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
    <Fragment key={at}>{one(token, depth, live)}</Fragment>
  ));
}

function one(token: Token, depth: number, live: boolean): ReactNode {
  if (depth > DEEPEST) return token.raw;
  const inside = () => draw((token as Tokens.Generic).tokens, depth + 1, live);
  switch (token.type) {
    case "space":
      return null;
    case "heading": {
      const size = token.depth === 1 ? "text-xl" : token.depth === 2 ? "text-lg" : "text-base";
      return (
        // Below the headings of the app itself.
        // biome-ignore lint/a11y/useSemanticElements: the level is known only now.
        <div
          role="heading"
          aria-level={Math.min(6, token.depth + 2)}
          className={`mt-2 font-semibold first:mt-0 ${size}`}
        >
          {inside()}
        </div>
      );
    }
    case "paragraph":
      return <p>{inside()}</p>;
    case "text":
      return token.tokens ? inside() : live ? words(token.text) : token.text;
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
      return <hr className="my-2" />;
    case "codespan":
      return <code className={mono}>{token.text}</code>;
    case "code": {
      const lines = token.text.split("\n").length;
      const block = (
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="max-h-80 overflow-auto rounded-md bg-muted p-2 font-mono text-xs"
        >
          {token.lang ? <span className="block text-muted-foreground">{token.lang}</span> : null}
          {token.text}
        </pre>
      );
      // A long one is folded, so that the answer reads as words.
      return lines <= SHORT_CODE ? (
        block
      ) : (
        <details className="min-w-0">
          <summary className="cursor-pointer text-muted-foreground">Code, {lines} lines</summary>
          {block}
        </details>
      );
    }
    case "blockquote":
      return <blockquote className="grid gap-2 border-l-2 pl-3 text-muted-foreground">{inside()}</blockquote>;
    case "list": {
      const items = (token as Tokens.List).items.map((item, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an answer only grows at its end.
        <li key={at} className="pl-1">
          {draw(item.tokens, depth + 1, live)}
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
      const { header, rows, align } = token as Tokens.Table;
      // Lines between rows only, so that the columns read as one table.
      const cell = "border-b px-3 py-1.5 align-top";
      const side = (column: number) => ({ textAlign: align[column] ?? ("left" as const) });
      return (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        <div tabIndex={0} className="max-w-full justify-self-start overflow-x-auto rounded-lg border">
          <table className="border-collapse text-sm wrap-break-word [&_tbody_tr:last-child_td]:border-b-0">
            <thead>
              <tr>
                {header.map((c, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns have no other name.
                  <th key={at} className={`${cell} bg-muted font-semibold`} style={side(at)}>
                    {draw(c.tokens, depth + 1, live)}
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
                    <td key={column} className={cell} style={side(column)}>
                      {draw(c.tokens, depth + 1, live)}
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
      // A file on this computer is named by the words alone: its whole path is noise.
      if (!/^(?:[a-z][a-z0-9+.-]+:|\/\/|www\.)/i.test(token.href) && token.text !== token.href) return inside();
      // The words may say another place than the address.
      return token.raw === token.href || token.text === token.href ? (
        <span className="wrap-anywhere underline decoration-dotted">{token.href}</span>
      ) : (
        <>
          {inside()} <span className="wrap-anywhere text-muted-foreground">({token.href})</span>
        </>
      );
    default:
      // HTML, pictures and whatever else there may be.
      return token.raw;
  }
}

/** Drawn again only when the text changed. */
export const Reply = memo(function Reply({ text, live = false }: { text: string; live?: boolean }) {
  // A line may end as on Windows. Any other carriage return is shown.
  const shown = visible(text.replace(/\r\n/g, "\n"));
  const all = parts(shown);
  return all ? (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 wrap-anywhere">{draw(all, 0, live)}</div>
  ) : (
    <p className="wrap-anywhere whitespace-pre-wrap">{shown}</p>
  );
});

/** A reply while the agent writes it: the words come in at an even pace. */
export function Arriving({ text, arriving }: { text: string; arriving: boolean }) {
  const [shown, live] = useReveal(text, arriving);
  return <Reply text={shown} live={live} />;
}

/** For the parts from `@openform/ui` that show what a tool or an agent wrote. */
export const DRAW: Draw = { words: (text) => <Reply text={text} />, plain: visible };
