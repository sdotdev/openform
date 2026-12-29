import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Draft, draftLasts, keepDraft, MOST_KEPT, readDraft, unsavedFiles } from "./drafts";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  get length() {
    return store.size;
  },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k),
});

const draft = (text: string): Draft => ({ text, base: "", revision: "r", crlf: false, bom: false });

describe("drafts", () => {
  beforeEach(() => store.clear());

  it("keeps what fits, and holds the rest only while the window is open", () => {
    const half = "a".repeat(MOST_KEPT / 2);
    expect(keepDraft("p", "one", draft(half))).toBe(true);
    expect(keepDraft("p", "two", draft("small"))).toBe(true);
    // Too much together. The older draft of the same file goes from the store too.
    expect(keepDraft("p", "two", draft(half))).toBe(false);
    expect(draftLasts("p", "two")).toBe(false);
    expect(readDraft("p", "two")?.text).toBe(half);
    expect(unsavedFiles("p")).toEqual(new Set(["one", "two"]));
    expect([...store.values()].join("").length).toBeLessThanOrEqual(MOST_KEPT);
    // Room again.
    keepDraft("p", "one", undefined);
    expect(keepDraft("p", "two", draft(half))).toBe(true);
  });
});
