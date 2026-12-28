import { Fragment } from "react";

/** A name that wraps between its words, and never at a hyphen unless the word alone is too wide. */
export function Name({ of }: { of: string }) {
  return of.split(" ").map((word, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the words of one name, in order.
    <Fragment key={at}>
      {at > 0 && " "}
      {word.includes("-") ? <span className="inline-block max-w-full">{word}</span> : word}
    </Fragment>
  ));
}
