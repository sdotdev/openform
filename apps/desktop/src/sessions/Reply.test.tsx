import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { parts, Reply } from "./Reply";

const html = (text: string) => renderToStaticMarkup(createElement(Reply, { text }));
/** The same on a clock that stands still, as a busy computer can take longer than an answer may. */
const inTime = (text: string) => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  try {
    return html(text);
  } finally {
    clock.mockRestore();
  }
};

test("an answer is drawn with its headings, lists, tables and code", () => {
  const out = inTime(
    "## Plan\n\n**Clarify** the `arm`\n\n1. One\n2. Two\n   - [x] Inside\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet a;\n```",
  );
  for (const part of ['role="heading" aria-level="4"', "<strong", "<ol", "<ul", "<th", "<td", "<pre", "let a;", "☑ "])
    expect(out).toContain(part);
  for (const mark of ["##", "**", "```", "|--"]) expect(out).not.toContain(mark);
});

test("nothing in an answer can run, load or be pressed, and nothing of it is hidden", () => {
  const nasty = [
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "![a picture](https://evil.example/p.png)",
    "[your bank](https://evil.example/)",
    "[run](javascript:alert(1))",
    "[ref][r]",
    "<!-- a note -->",
    "<svg/onload=alert(1)>",
    "https://evil.example/plain",
    "a <b onclick=alert(1)>b</b>",
    "\u202Etxt.exe",
  ];
  const out = inTime(`${nasty.join("\n\n")}\n\n[r]: https://evil.example/r "title"`);
  expect(out).not.toMatch(/<(a|img|script|svg|iframe|b|style|link)[ >/]/);
  expect(out).not.toMatch(/ (href|src|on\w+|style)="/);
  // The words never stand without the address behind them.
  expect(out).toContain("your bank <span");
  for (const seen of [
    "(https://evil.example/)",
    "(javascript:alert(1))",
    "p.png",
    "onerror",
    "a note",
    "[U+202E]txt.exe",
  ])
    expect(out).toContain(seen);
});

test("an answer made to be slow or too deep is shown as it was written", () => {
  for (const [piece, times] of [
    ["a_*", 30_000],
    ["> ", 20_000],
    ["[", 90_000],
    ["- ", 5_000],
    ["a_*a_*a_*\n\n", 9_000],
  ] as const) {
    const text = piece.repeat(times);
    const from = performance.now();
    parts(text);
    // Without the limits some of these take minutes.
    expect(performance.now() - from).toBeLessThan(1500);
  }
  expect(html(`${"> ".repeat(20_000)}deep`)).toContain("deep");
  expect(html(`${"> ".repeat(40)}deep`)).toContain("deep");
});

test("when the time is up, the rest is shown as it was written", () => {
  let clock = 0;
  // Each look at the clock is 30 ms later, so only the first piece is read.
  const all = parts("a **b**\n\nc **d**", () => {
    clock += 30;
    return clock;
  });
  const kinds = all?.map((t) => ("tokens" in t ? t.tokens?.map((i) => i.type) : []));
  expect(kinds).toEqual([["text", "strong"], [], ["text"]]);
});

test("lines may end as on Windows, and a lone carriage return is shown", () => {
  expect(html("- one\r\n- two\r\n")).toMatch(/<li[^>]*>one<\/li><li[^>]*>two<\/li>/);
  expect(html("rm x\rls")).toContain("[U+000D]");
});
