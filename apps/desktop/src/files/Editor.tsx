// The open file as code to type in: colours, line numbers, find and replace.
// Loaded only when a file is edited.

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState, type Extension, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

// The same endings as the colours of a file that is read (language.ts).
const BY_ENDING: Record<string, () => Extension> = {
  css,
  html,
  svg: xml,
  xml,
  ini: () => StreamLanguage.define(properties),
  sh: () => StreamLanguage.define(shell),
  toml: () => StreamLanguage.define(toml),
  yaml,
  yml: yaml,
  c: cpp,
  cc: cpp,
  cpp,
  cxx: cpp,
  h: cpp,
  hpp: cpp,
  ino: cpp,
  js: javascript,
  mjs: javascript,
  cjs: javascript,
  ts: () => javascript({ typescript: true }),
  json,
  md: markdown,
  py: python,
};

// The same variables as the colours of a file that is read, so both look alike.
const colour = (name: string) => ({ color: `var(--shiki-token-${name})` });
const colours = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.processingInstruction], ...colour("keyword") },
  { tag: [tags.string, tags.special(tags.string)], ...colour("string") },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], ...colour("constant") },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], ...colour("function") },
  { tag: tags.comment, ...colour("comment") },
  { tag: [tags.punctuation, tags.operator], ...colour("punctuation") },
  { tag: [tags.link, tags.url], ...colour("link") },
  { tag: tags.heading, fontWeight: "600" },
]);

const look = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--text-xs)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  // openform's rule for scrollbars does not reach into the editor, so it is said again.
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.25rem",
    scrollbarWidth: "thin",
    scrollbarColor: "transparent transparent",
  },
  "&:hover .cm-scroller, &:focus-within .cm-scroller": { scrollbarColor: "var(--scroll-thumb) transparent" },
  ".cm-content": { caretColor: "var(--foreground)", padding: "0 0 1rem" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": { backgroundColor: "var(--background)", color: "var(--muted-foreground)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.75rem 0 1rem" },
  "& .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--primary) 35%, transparent)",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--muted)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--muted)", outline: "1px solid var(--ring)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in oklab, var(--primary) 25%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in oklab, var(--primary) 55%, transparent)" },
  // The find and replace bar, filled and round as openform's own fields and buttons are.
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--foreground)", fontFamily: "var(--font-sans)" },
  ".cm-panels.cm-panels-top": { border: "none" },
  ".cm-panel.cm-search": { padding: "0.5rem 2rem 0.5rem 0.75rem" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": { margin: "0.125rem 0.25rem 0.125rem 0" },
  ".cm-textfield": {
    backgroundColor: "var(--muted)",
    border: "1px solid transparent",
    borderRadius: "0.5rem",
    padding: "0.25rem 0.5rem",
  },
  ".cm-textfield:focus": { outline: "none", borderColor: "var(--ring)" },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--secondary)",
    color: "var(--secondary-foreground)",
    border: "none",
    borderRadius: "var(--radius-pill)",
    padding: "0.25rem 0.75rem",
  },
  ".cm-panel.cm-search [name=close]": { color: "var(--muted-foreground)", right: "0.5rem", top: "0.5rem" },
});

/** The words of the find bar, in sentence case. */
const words = EditorState.phrases.of({
  next: "Next",
  previous: "Previous",
  all: "All",
  "match case": "Match case",
  regexp: "Regular expression",
  "by word": "Whole word",
  replace: "Replace",
  "replace all": "Replace all",
  close: "Close",
});

/** Marks a change that came from outside, which is not typing. */
const fromOutside = Annotation.define<boolean>();

/** About how long a change takes to type itself in, in ms. */
const TYPED = 1500;

/**
 * Puts another program's text in place of `from` to `to`, a little on each frame.
 * A key or a press of the user's puts the rest in first, so that they never edit half a file.
 * Returns what stops it.
 */
function typeIn(view: EditorView, from: number, to: number, insert: string) {
  const put = (start: number, end: number, words: string, follow: boolean) =>
    view.dispatch({
      changes: { from: start, to: end, insert: words },
      annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
      ...(follow && { effects: EditorView.scrollIntoView(start + words.length) }),
    });
  if (insert.length < 8 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    put(from, to, insert, false);
    return undefined;
  }
  put(from, to, "", true);
  let done = 0;
  let frame = 0;
  let began = 0;
  const events = ["keydown", "beforeinput", "paste", "drop", "pointerdown"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const name of events) view.dom.removeEventListener(name, finish, true);
  };
  const write = (upTo: number, follow: boolean) => {
    // Never between the two halves of one sign.
    const half = insert.charCodeAt(upTo - 1);
    const end = half >= 0xd800 && half <= 0xdbff ? upTo + 1 : upTo;
    if (end > done) put(from + done, from + done, insert.slice(done, end), follow);
    done = Math.max(done, end);
  };
  const finish = () => {
    stop();
    write(insert.length, false);
  };
  const tick = (now: number) => {
    began ||= now;
    write(Math.min(insert.length, Math.ceil((insert.length * (now - began)) / TYPED)), true);
    if (done < insert.length) frame = requestAnimationFrame(tick);
    else stop();
  };
  for (const name of events) view.dom.addEventListener(name, finish, true);
  frame = requestAnimationFrame(tick);
  return stop;
}

export default function Editor({
  text,
  name,
  change,
  save,
  fresh = false,
}: {
  /** The agent has just written it, so it is typed in from nothing. */
  fresh?: boolean;
  text: string;
  name: string;
  change: (text: string) => void;
  save: () => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  // The editor is made once, and calls what is current.
  const now = useRef({ text, change, save });
  now.current = { text, change, save };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fresh` matters only as the editor is made.
  useEffect(() => {
    if (!place.current) return;
    // The page lets no <style> in that it did not bring (tauri.conf.json), and the
    // editor makes its styles as it runs. In a shadow root it hands them over as a
    // style sheet object, which the page's rules allow.
    const root = place.current.shadowRoot ?? place.current.attachShadow({ mode: "open" });
    const start = now.current.text;
    const shown = fresh ? "" : start;
    const ending = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    const language = Object.hasOwn(BY_ENDING, ending) ? BY_ENDING[ending] : undefined;
    const view = new EditorView({
      parent: root,
      root,
      state: EditorState.create({
        doc: shown,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          // As the file does it already: with tabs, or with two spaces.
          indentUnit.of(/^\t/m.test(start) ? "\t" : "  "),
          EditorState.tabSize.of(4),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                now.current.save();
                return true;
              },
              preventDefault: true,
              stopPropagation: true,
            },
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
            // Escape and then Tab moves on, so that the keyboard is not caught in the text.
            indentWithTab,
          ]),
          language ? language() : [],
          // Prose wraps, as it does when it is read.
          /^(md|markdown|txt)$/.test(ending) ? EditorView.lineWrapping : [],
          syntaxHighlighting(colours),
          look,
          words,
          EditorView.contentAttributes.of({
            "aria-label": `Text of ${name}`,
            autocapitalize: "off",
            autocorrect: "off",
            spellcheck: "false",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((t) => t.annotation(fromOutside))) {
              now.current.change(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    editor.current = view;
    view.focus();
    return () => view.destroy();
  }, [name]);

  // Text that another program wrote is taken up, typed in so that the change is seen.
  // Only what differs is replaced, so that the cursor stays where it was.
  useEffect(() => {
    const view = editor.current;
    if (!view) return;
    const old = view.state.doc.toString();
    if (old === text) return;
    let from = 0;
    while (from < old.length && old[from] === text[from]) from++;
    let end = 0;
    while (end < old.length - from && end < text.length - from && old.at(-1 - end) === text.at(-1 - end)) end++;
    const insert = text.slice(from, text.length - end);
    return typeIn(view, from, old.length - end, insert);
  }, [text]);

  return <div ref={place} className="min-h-0 flex-1 overflow-hidden" />;
}
