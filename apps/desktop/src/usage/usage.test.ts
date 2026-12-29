import type { ConnectionSetup } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { limits } from "./Usage";

const of = (windows: { name: string; used_percent?: number; resets?: string }[]) =>
  [{ provider: "codex", title: "Codex", usage: { provider: "codex", windows } }] as unknown as ConnectionSetup[];
const NOW = Date.parse("2026-12-28T12:00:00Z");

describe("limits", () => {
  it("says what is left of a window", () => {
    expect(limits(of([{ name: "week", used_percent: 42 }]), NOW)).toMatchObject([{ name: "Codex, week", left: 58 }]);
  });
  it("leaves out what is not known or has reset", () => {
    const windows = [{ name: "5 hours" }, { name: "week", used_percent: 9, resets: "2026-12-28T11:00:00Z" }];
    expect(limits(of(windows), NOW)).toEqual([]);
    expect(limits(undefined, NOW)).toEqual([]);
  });
});
