// The open file as text to type in, with the number of each line.

import { useRef } from "react";

/** How wide a tab is shown. */
const TAB = 4;

/** The longest line, counted as it is shown. */
const widest = (lines: string[]) =>
  lines.reduce((most, line) => Math.max(most, line.length + (line.split("\t").length - 1) * (TAB - 1)), 0);

export function Editor({
  text,
  name,
  change,
  save,
}: {
  text: string;
  name: string;
  change: (text: string) => void;
  save: () => void;
}) {
  const lines = text.split("\n");

  // Through the browser, so that undo still works.
  const insert = (words: string) => document.execCommand("insertText", false, words);
  // After Escape, Tab moves on again, so that the keyboard is not caught in the text.
  const leave = useRef(false);

  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      save();
      return;
    }
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== "Tab") leave.current = false;
    if (e.key === "Escape") {
      leave.current = true;
    } else if (e.key === "Tab" && !e.shiftKey && !leave.current) {
      e.preventDefault();
      // As the file does it already: with tabs, or with two spaces.
      insert(/^\t/m.test(text) ? "\t" : "  ");
    } else if (e.key === "Enter") {
      // The next line starts as far in as this one.
      const before = e.currentTarget.value.slice(0, e.currentTarget.selectionStart);
      const indent = /(?:^|\n)([ \t]*)[^\n]*$/.exec(before)?.[1] ?? "";
      if (indent) {
        e.preventDefault();
        insert(`\n${indent}`);
      }
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-5">
      <div className="flex min-h-full gap-4">
        <pre aria-hidden="true" className="text-right text-muted-foreground select-none">
          {lines.map((_, i) => i + 1).join("\n")}
        </pre>
        <textarea
          aria-label={`Text of ${name}`}
          className="min-w-0 flex-1 resize-none overflow-x-auto overflow-y-hidden whitespace-pre bg-transparent leading-5 outline-none"
          style={{ tabSize: TAB, minWidth: `${widest(lines) + 2}ch` }}
          rows={lines.length}
          value={text}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          // biome-ignore lint/a11y/noAutofocus: the user has just asked to type here.
          autoFocus
          onChange={(e) => change(e.target.value)}
          onKeyDown={keys}
        />
      </div>
    </div>
  );
}
